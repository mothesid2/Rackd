// Part B on the register: time clock, breaks, edits, permissions, daily sales rows. Runs real handlers.
const assert = require('assert/strict');
const path = require('path');
const { DateTime } = require('luxon');
const { db, check, call, ok, run, addUser, signIn, setting, D } = require('./_harness');
const { registerTimeClockHandlers } = require(path.join(D, 'main/ipc/timeclock'));
const { registerProductHandlers } = require(path.join(D, 'main/ipc/products'));
const sync = require(path.join(D, 'main/supabase/sync'));
const daily = require(path.join(D, 'main/dailySales'));
const perms = require(path.join(D, 'main/permissions'));
const { buildFullReport } = require(path.join(D, 'main/ipc/xzout'));
const { nowCT, currentBusinessDate } = require(path.join(D, 'main/utils/time'));

run(async () => {
  registerTimeClockHandlers(); registerProductHandlers();
  const owner = addUser('Olive', 'admin', '1111'), mgr = addUser('Mel', 'manager', '2222'), sam = addUser('Sam', 'cashier', '3333'), kit = addUser('Kit', 'cashier', '4444');
  const queue = (t) => db.prepare('SELECT operation, payload FROM sync_queue WHERE table_name = ? ORDER BY id').all(t).map((r) => ({ op: r.operation, ...JSON.parse(r.payload) }));
  const ago = (h) => DateTime.now().minus({ hours: h }).toISO();

  await check('clock in, break, clock out; clocking out ends the break; all queued', async () => {
    signIn(sam);
    assert.equal((await ok('timeclock:punch')).action, 'in');
    assert.equal((await ok('timeclock:break')).action, 'break_start');
    assert.equal((await ok('timeclock:punch')).action, 'out');
    const e = (await ok('timeclock:entries', ago(1), ago(-1))).entries;
    assert.equal(e.length, 1); assert.ok(e[0].breaks[0].end); assert.equal(e[0].source, 'pos');
    assert.deepEqual(queue('time_clock').map((x) => x.op), ['insert', 'update']);
    assert.equal(queue('time_breaks').length, 2); assert.equal(queue('time_clock')[0].source, 'pos');
    assert.equal((await call('timeclock:break')).success, false);
  });
  await check('never two open entries for one person', async () => {
    signIn(sam); await ok('timeclock:punch');
    assert.equal((await call('timeclock:quick', sam.id, '3333', 'in')).success, false);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM time_clock WHERE employee_uid = ? AND clock_out IS NULL').get(sam.uid).n, 1);
    await ok('timeclock:punch');
  });
  await check('sign-in screen clock: right PIN only, no register session', async () => {
    signIn(null);
    assert.equal((await call('timeclock:quick', kit.id, '0000', 'in')).success, false);
    assert.equal((await ok('timeclock:quick', kit.id, '4444')).clocked_in, false);
    assert.equal((await ok('timeclock:quick', kit.id, '4444', 'in')).clocked_in, true);
    assert.equal((await ok('timeclock:quick', kit.id, '4444', 'break')).on_break, true);
    assert.equal((await ok('timeclock:quick', kit.id, '4444', 'out')).clocked_in, false);
    assert.equal((await call('timeclock:punch')).success, false);
  });
  await check('employees clock only themselves and cannot edit or read others', async () => {
    signIn(sam);
    assert.equal((await call('timeclock:punch', kit.uid)).needsOverride, true);
    assert.equal((await call('timeclock:entries', ago(24), ago(-1), kit.uid)).success, false);
    assert.equal((await call('timeclock:entries', ago(24), ago(-1), 'all')).success, false);
    assert.equal((await call('timeclock:edit', { employee_uid: sam.uid, clock_in: ago(3), clock_out: ago(2), reason: 'please' })).success, false);
    assert.equal((await ok('timeclock:punch', kit.uid, '2222')).action, 'in');
    signIn(mgr); assert.equal((await ok('timeclock:punch', kit.uid)).action, 'out');
  });
  await check('manager edits need a reason, are audited, and mark the entry', async () => {
    signIn(mgr);
    const e = (await ok('timeclock:entries', ago(5), ago(-1), sam.uid)).entries[0];
    assert.match((await call('timeclock:edit', { uid: e.uid, clock_in: ago(8), clock_out: ago(6), reason: ' ' })).error, /reason/);
    assert.match((await call('timeclock:edit', { uid: e.uid, clock_in: ago(6), clock_out: ago(8), reason: 'fix it' })).error, /after clock in/);
    assert.match((await call('timeclock:edit', { uid: e.uid, clock_in: ago(1), clock_out: ago(-2), reason: 'fix it' })).error, /future/);
    await ok('timeclock:edit', { uid: e.uid, clock_in: ago(8), clock_out: ago(4), breaks: [{ start: ago(6), end: ago(5.5) }], reason: 'Forgot to clock in' });
    const after = (await ok('timeclock:entries', ago(9), ago(-1), sam.uid)).entries.find((x) => x.uid === e.uid);
    assert.equal(after.edited, true); assert.equal(after.breaks.length, 1);
    assert.match((await call('timeclock:edit', { employee_uid: sam.uid, clock_in: ago(5), clock_out: ago(4.5), reason: 'missed one' })).error, /overlaps/);
    const log = queue('time_entry_edits');
    assert.equal(log.length, 1); assert.equal(log[0].edited_by_name, 'Mel'); assert.equal(log[0].old_value.clock_in, e.clock_in); assert.equal(log[0].op, 'insert');
    assert.throws(() => db.prepare("UPDATE time_entry_edits SET reason = 'other'").run(), /append-only/);
    assert.match((await call('timeclock:edit', { employee_uid: mgr.uid, clock_in: ago(3), clock_out: ago(2), reason: 'my own' })).error, /own time/);
    await ok('timeclock:edit', { uid: e.uid, delete: true, reason: 'Duplicate' });
    assert.equal(queue('time_clock').at(-1).deleted, true); assert.equal(queue('time_entry_edits').length, 2);
  });
  await check('an entry left open is flagged and stays open', async () => {
    db.prepare("INSERT INTO time_clock (uid, employee_uid, employee_name, clock_in) VALUES ('old', ?, 'Kit', ?)").run(kit.uid, ago(15));
    signIn(mgr);
    assert.equal((await ok('timeclock:status')).employees.find((x) => x.uid === kit.uid).forgotten, true);
    setting('staff_settings', JSON.stringify({ forgotten_after_hours: 20 }));
    assert.equal((await ok('timeclock:status')).employees.find((x) => x.uid === kit.uid).forgotten, false);
    assert.equal(db.prepare("SELECT clock_out FROM time_clock WHERE uid = 'old'").get().clock_out, null);
  });
  await check('PIN setting is respected on the time clock page', async () => {
    setting('staff_settings', JSON.stringify({ require_pin_at_pos: true })); signIn(sam);
    assert.equal((await call('timeclock:punch')).needsPin, true);
    assert.equal((await call('timeclock:punch', undefined, undefined, '9999')).success, false);
    assert.equal((await ok('timeclock:punch', undefined, undefined, '3333')).action, 'in');
    await ok('timeclock:punch', undefined, undefined, '3333'); setting('staff_settings', '{}');
  });
  await check('phone punches and portal edits arrive, a break waiting to sync is not overwritten', () => {
    sync.applyTimeClock({ uid: 'phone-1', employee_uid: sam.uid, employee_name: 'Sam', clock_in: ago(2), clock_out: null, source: 'staff_app', flags: ['offline'], register_id: 'staff-app', updated_at: ago(0) }, db);
    sync.applyTimeBreak({ uid: 'pb', entry_uid: 'phone-1', start_at: ago(1), end_at: null, updated_at: ago(0) }, db);
    assert.equal(db.prepare("SELECT source FROM time_clock WHERE uid = 'phone-1'").get().source, 'staff_app');
    sync.enqueueTimeBreak('pb', db);
    sync.applyTimeBreak({ uid: 'pb', entry_uid: 'phone-1', start_at: ago(1), end_at: ago(0.5) }, db);
    assert.equal(db.prepare("SELECT end_at FROM time_breaks WHERE uid = 'pb'").get().end_at, null);
    sync.applyTimeClock({ uid: 'phone-1', deleted: true }, db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM time_clock WHERE uid = 'phone-1'").get().n, 0);
  });
  await check("the owner's permission matrix works offline on the register", async () => {
    const has = (u, k) => perms.userHasPermission(db, u.id, k).granted;
    assert.ok(has(owner, 'clock_others') && has(owner, 'apply_discount')); assert.ok(has(mgr, 'clock_others') && has(mgr, 'apply_discount')); assert.ok(!has(sam, 'clock_others'));
    sync.applyRolePermission({ role: 'manager', permission_key: 'clock_others', is_granted: false }, db);
    assert.ok(!has(mgr, 'clock_others')); assert.ok(has(owner, 'clock_others'));
    signIn(sam); assert.equal((await call('timeclock:punch', kit.uid, '2222')).success, false, 'a manager cannot lend a permission they lack');
    assert.equal((await ok('timeclock:punch', kit.uid, '1111')).action, 'out');
    sync.applyRolePermission({ role: 'manager', permission_key: 'clock_others', is_granted: true }, db);
    db.prepare("INSERT INTO employee_permissions (uid, employee_uid, permission_key, is_granted) VALUES ('p1', ?, 'edit_time_entries', 1)").run(sam.uid);
    assert.ok(!has(sam, 'edit_time_entries'), 'an employee can never hold it');
  });
  await check('item costs can be switched off for managers, and saving an item keeps the cost', async () => {
    const id = Number(db.prepare("INSERT INTO products (barcode, name, price, cost, stock_qty) VALUES ('C1', 'Trail Mix', 4, 2.5, 10)").run().lastInsertRowid);
    signIn(mgr); assert.equal((await ok('products:search', 'Trail')).products[0].cost, 2.5);
    sync.applyRolePermission({ role: 'manager', permission_key: 'view_costs', is_granted: false }, db);
    assert.equal((await ok('products:search', 'Trail')).products[0].cost, null); assert.equal((await ok('products:getByBarcode', 'C1')).product.cost, null);
    await ok('products:update', id, { name: 'Trail Mix XL', cost: 0 });
    assert.deepEqual(db.prepare('SELECT name, cost FROM products WHERE id = ?').get(id), { name: 'Trail Mix XL', cost: 2.5 });
    signIn(owner); assert.equal((await ok('products:search', 'Trail')).products[0].cost, 2.5);
  });

  const sale = (total, method, extra = {}) => {
    const tax = Math.round(total * 8) / 100;
    return Number(db.prepare(`INSERT INTO transactions (cashier_id, subtotal, tax_amount, discount_amount, total, payment_method, payment_status, original_txn_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, ?)`)
      .run(sam.id, total, tax, extra.discount || 0, total + tax, method, extra.original ?? null, extra.at || nowCT()).lastInsertRowid);
  };
  await check('daily sales row equals the X report and lists refunds, voids and no-sale opens', async () => {
    const a = sale(100, 'cash', { discount: 5 }); sale(50, 'card'); sale(-10, 'cash', { original: a }); const v = sale(30, 'cash');
    db.prepare("INSERT INTO transaction_items (transaction_id, qty, unit_price, line_total, category) VALUES (?, 2, 50, 100, 'Snacks')").run(a);
    db.prepare("INSERT INTO drawer_log (cashier_name, event, amount, note) VALUES ('Sam', 'manual_open', 0, 'Change'), ('Sam', 'cash_drop', 40, 'Drop')").run();
    const { deleteTransactionReversed } = require(path.join(D, 'main/ipc/transactions'));
    assert.equal(deleteTransactionReversed(db, v, mgr.id).success, true);
    const today = currentBusinessDate(db), d = daily.buildDailySales(db, today), x = buildFullReport(db, DateTime.now().setZone('America/Chicago').startOf('day').toISO(), 'x');
    const near = (p, q) => assert.ok(Math.abs(p - q) < 0.005, `${p} vs ${q}`);
    near(d.totals.gross, x.gross_sales); near(d.totals.total, x.net_sales); near(d.totals.tax, x.tax_total); near(d.totals.cash, x.cash_total); near(d.totals.card, x.card_total); assert.equal(d.totals.count, x.sale_count);
    assert.deepEqual([d.refunds.count, d.refunds.amount, d.voids.count, d.voids.amount, d.no_sales, d.cash_drops.amount], [1, 10.8, 1, 32.4, 1, 40]);
    const voided = d.events.find((e) => e.kind === 'void'); assert.equal(voided.by, 'Mel'); assert.match(voided.note, /Sam/);
    assert.equal(d.by_category[0].category, 'Snacks');
  });
  await check('a Z report matches the sales on file, and a later void shows as a difference', async () => {
    const { zDifferences } = require(path.join(D, 'shared/sales'));
    const late = sale(20, 'cash', { at: DateTime.now().setZone('America/Chicago').minus({ seconds: 2 }).toISO() });
    const start = DateTime.now().setZone('America/Chicago').startOf('day').toISO(), z = buildFullReport(db, start, 'x');
    db.prepare(`INSERT INTO z_reports (generated_at, shift_opened_at, cash_total, card_total, split_total, sale_count, tax_total, discount_total, gross_sales, net_sales, report_json) VALUES (?, ?, 0, 0, 0, 0, 0, 0, 0, 0, ?)`).run(z.generated_at, start, JSON.stringify(z));
    const today = currentBusinessDate(db);
    assert.deepEqual(zDifferences(daily.buildDailySales(db, today).z[0]), []);
    require(path.join(D, 'main/ipc/transactions')).deleteTransactionReversed(db, late, mgr.id);
    assert.ok(zDifferences(daily.buildDailySales(db, today).z[0]).some((x) => x.key === 'total' && Math.abs(x.printed - x.on_file - 21.6) < 0.01));
  });
  await check('each day is queued once until its figures change', () => {
    const n = daily.publishDailySales(db);
    if (n === 0) { console.log('        (cloud address not configured here, queueing skipped)'); return; }
    assert.equal(daily.publishDailySales(db), 0);
    sale(5, 'cash'); assert.equal(daily.publishDailySales(db), 1);
    const row = queue('daily_sales').at(-1); assert.equal(row.business_date, currentBusinessDate(db)); assert.equal(row.op, 'update');
  });
  await check('everything queued for the cloud fits the shared data contract', () => {
    const { TABLES } = require(path.join(D, 'shared/contract')); let seen = 0;
    for (const r of db.prepare('SELECT DISTINCT table_name FROM sync_queue').all()) {
      const policy = sync.isSyncAllowed(r.table_name, 'update').cloudTable ? sync.isSyncAllowed(r.table_name, 'update') : sync.isSyncAllowed(r.table_name, 'insert'), columns = TABLES[policy.cloudTable];
      if (!columns) continue;
      seen++; for (const row of queue(r.table_name)) for (const k of Object.keys(row)) assert.ok(k === 'op' || columns.includes(k), `${policy.cloudTable} has no column ${k}`);
    }
    assert.ok(seen >= 3, `only ${seen} tables checked`);
  });
  await check('migration 025 rolls back and reapplies', () => {
    const { rollbackMigration, runMigrations } = require(path.join(D, 'main/db/migrations')), Database = require('better-sqlite3'), m = new Database(':memory:');
    require(path.join(D, 'main/db/schema')).initSchema(m); runMigrations(m); rollbackMigration(m, 25);
    assert.equal(m.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('time_breaks','voided_sales')").get().n, 0);
    runMigrations(m); assert.equal(m.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('time_breaks','voided_sales')").get().n, 2);
  });
});
