// Part C on the register: count sheets, blind entry, results, stock updates, shrink, offline sync. Runs real handlers.
const assert = require('assert/strict');
const path = require('path');
const { randomUUID } = require('crypto');
const { db, check, call, ok, run, addUser, signIn, setting, D } = require('./_harness');
const { registerCountHandlers } = require(path.join(D, 'main/ipc/counts')), { registerProductHandlers } = require(path.join(D, 'main/ipc/products'));
const sync = require(path.join(D, 'main/supabase/sync')), S = require(path.join(D, 'shared/sheet')), C = require(path.join(D, 'shared/counts')), P = require(path.join(D, 'shared/packs'));

run(async () => {
  registerCountHandlers(); registerProductHandlers();
  const owner = addUser('Olive', 'admin', '1111'), mgr = addUser('Mel', 'manager', '2222'), sam = addUser('Sam', 'cashier', '3333');
  const rpc = async (name, args) => (await ok('counts:rpc', name, args)).data, refused = async (name, args) => (await call('counts:rpc', name, args)).error;
  const product = (name, vendor, qty, o = {}) => Number(db.prepare('INSERT INTO products (barcode, name, category, vendor, price, cost, stock_qty) VALUES (?, ?, ?, ?, ?, ?, ?)').run(o.barcode === undefined ? 'B-' + name : o.barcode, name, o.category ?? 'Snacks', vendor, o.price ?? 5, o.cost ?? 2, qty).lastInsertRowid);
  const stock = (id) => db.prepare('SELECT stock_qty n FROM products WHERE id = ?').get(id).n;
  const sell = (id, n) => db.transaction(() => { db.prepare('UPDATE products SET stock_qty = MAX(0, stock_qty - ?) WHERE id = ?').run(n, id); sync.enqueueStockMovement(id, -n, 'sale', db); })();
  const queue = (t) => db.prepare('SELECT payload FROM sync_queue WHERE table_name = ? ORDER BY id').all(t).map((r) => JSON.parse(r.payload));
  const enter = (s, item, units, type = 'count') => rpc('ct_entry', { p_session: s.uid, p_entries: [{ uid: randomUUID(), item: s.items.find((i) => i.name === item).uid, type, units }] });
  const start = async (o = {}) => rpc('ct_generate', { p_session: randomUUID(), p_category: o.category ?? 'Snacks', p_options: o.options });
  const result = async (s, name) => (await rpc('ct_results', { p_session: s.uid })).items.find((i) => i.name === name);
  const wait = () => new Promise((r) => setTimeout(r, 3));

  const trail = product('Trail Mix', 'Prairie', 40), pretzels = product('Pretzels', 'alpine', 12), granola = product('Granola', 'Prairie', 0), gum = product('Gum', null, 8), bulk = product('Bulk Candy', 'Prairie', 10, { barcode: null });
  const jerky = product('Jerky', 'Prairie', 5); db.prepare("INSERT INTO product_variants (product_id, label, stock_qty) VALUES (?, 'Hot', 3)").run(jerky);
  db.prepare("INSERT INTO product_packs (uid, product_id, product_barcode, name, units_per_pack, barcode, is_default_receiving) VALUES (?, ?, 'B-Trail Mix', 'Case', 12, 'CASE-1', 1)").run(randomUUID(), trail);
  let s;

  await check('employees can reach no count function; managers can', async () => {
    signIn(sam);
    for (const [n, a] of [['ct_sessions'], ['ct_generate', { p_session: randomUUID(), p_category: 'Snacks' }], ['ct_session', { p_session: 'x' }], ['ct_entry', { p_session: 'x', p_entries: [] }], ['ct_add_item', { p_session: 'x' }], ['ct_submit', { p_session: 'x' }], ['ct_cancel', { p_session: 'x' }], ['ct_results', { p_session: 'x' }], ['ct_answer', { p_session: 'x', p_answers: [] }], ['ct_shrink', { p_from: '2026-01-01', p_to: '2026-02-01' }]]) assert.equal(await refused(n, a), 'forbidden', n);
    signIn(null); assert.equal(await refused('ct_sessions'), 'forbidden');
    signIn(mgr); assert.deepEqual(await rpc('ct_sessions'), []);
  });
  await check('sheet: vendor then name, unassigned last, packs, no numbers from inventory', async () => {
    s = await start();
    assert.deepEqual(s.items.map((i) => i.name), ['Pretzels', 'Bulk Candy', 'Granola', 'Trail Mix', 'Gum']); assert.deepEqual(s.left_out, ['Jerky']);
    assert.ok(!/expected|cost|price|on_hand|difference/.test(JSON.stringify(s)));
    const words = S.sheetOf(s, 'America/Chicago').flat().filter((m) => m.t === 'text').map((m) => m.text);
    assert.ok(words.includes('Trail Mix (Case of 12)') && words.includes('VENDOR: Unassigned')); assert.ok(!words.some((w) => /^\d+$/.test(w)), 'no bare numbers');
    assert.deepEqual(words.filter((w) => s.items.some((i) => w.startsWith(i.name))).map((w) => w.replace(/ \(.*/, '')), s.items.map((i) => i.name));          // entry order = printed order
    assert.equal(C.countFromCode(C.COUNT_LINK + s.uid), s.uid);
  });
  await check('every generated sheet is the inventory of that moment', async () => {
    const extra = product('Almonds', 'Alpine', 4), b = await start();
    assert.equal(b.items[0].name, 'Almonds'); assert.equal((await rpc('ct_session', { p_session: s.uid })).items.length, 5);
    assert.equal(db.prepare('SELECT expected_base_units_at_snapshot n FROM count_session_items WHERE session_uid = ? AND product_id = ?').get(b.uid, extra).n, 4);
    assert.equal((await start({ options: { which: 'in_stock' } })).items.some((i) => i.name === 'Granola'), false); assert.equal((await start({ options: { which: 'random', sample: 2 } })).items.length, 2);
    assert.equal(await refused('ct_generate', { p_session: randomUUID(), p_category: 'Nothing' }), 'no_items');
    db.prepare('DELETE FROM products WHERE id = ?').run(extra); await rpc('ct_cancel', { p_session: b.uid });
  });
  await check('blind entry, 2 cases and 5 loose = 29, sales during the count are not missing', async () => {
    assert.equal(await refused('ct_results', { p_session: s.uid }), 'not_submitted'); assert.equal(await refused('ct_submit', { p_session: s.uid }), 'nothing_counted');
    sell(trail, 10); await wait();
    assert.equal(P.toBaseUnits(2, 12, 5), 29); await enter(s, 'Trail Mix', P.toBaseUnits(2, 12, 5)); await wait(); sell(trail, 3);
    await enter(s, 'Pretzels', 10); await wait(); await enter(s, 'Pretzels', 11, 'recount'); await enter(s, 'Gum', 8); await enter(s, 'Bulk Candy', 12);
    assert.equal(await refused('ct_entry', { p_session: s.uid, p_entries: [{ uid: randomUUID(), item: s.items[0].uid, type: 'count', units: 1.5 }] }), 'units_invalid');
    const seen = await rpc('ct_session', { p_session: s.uid }); assert.equal(seen.status, 'counting'); assert.ok(!/expected|difference/.test(JSON.stringify(seen))); assert.deepEqual(seen.items[0].count, 10); assert.equal(seen.items[0].recount, 11);
    assert.equal((await rpc('ct_submit', { p_session: s.uid })).status, 'review');
    const t = await result(s, 'Trail Mix'); assert.deepEqual([t.expected, t.counted, t.difference], [30, 29, -1]);
    const p = await result(s, 'Pretzels'); assert.deepEqual([p.counted, p.difference], [11, -1]); assert.equal((await rpc('ct_results', { p_session: s.uid })).not_counted, 1);
  });
  await check('No changes nothing; Yes sets stock to the count plus later sales, once', async () => {
    const id = async (n) => (await result(s, n)).uid, yes = [{ item: await id('Trail Mix'), answer: 'yes', reason: 'shrink_unexplained', note: 'Shelf 2' }];
    assert.equal((await rpc('ct_answer', { p_session: s.uid, p_answers: [{ item: await id('Pretzels'), answer: 'no' }] })).applied, 0); assert.equal(stock(pretzels), 12);
    assert.equal(stock(trail), 27); assert.equal((await rpc('ct_answer', { p_session: s.uid, p_answers: [...yes, ...yes] })).applied, 1); assert.equal(stock(trail), 26);          // 29 counted, 3 sold since
    assert.equal((await rpc('ct_answer', { p_session: s.uid, p_answers: yes })).applied, 0); assert.equal(stock(trail), 26);
    assert.equal(await refused('ct_cancel', { p_session: s.uid }), 'count_closed');
    const last = await rpc('ct_answer', { p_session: s.uid, p_answers: [{ item: await id('Bulk Candy'), answer: 'yes' }] }); assert.deepEqual(last, { applied: 1, status: 'completed' }); assert.equal(stock(bulk), 12);
    const m = db.prepare("SELECT * FROM stock_movements WHERE reason = 'count' AND product_id = ?").all(trail); assert.equal(m.length, 1); assert.equal(m[0].delta, -1);
    const r = db.prepare('SELECT * FROM count_reviews WHERE session_uid = ? ORDER BY answered_at').all(s.uid); assert.equal(r.length, 3); assert.ok(r.every((x) => x.answered_by === mgr.uid && x.answered_at && x.device_id)); assert.deepEqual([r[0].answer, r[0].expected, r[0].counted, r[0].delta], ['no', 12, 11, -1]);
    assert.throws(() => db.prepare('DELETE FROM count_reviews').run(), /append-only/); assert.equal((await rpc('ct_session', { p_session: s.uid })).approved_by_name, 'Mel');
  });
  await check('stock that was already wrong at zero still ends at the counted number', async () => {
    sell(granola, 2); const g = await start(); await enter(g, 'Granola', 6); await rpc('ct_submit', { p_session: g.uid });
    await rpc('ct_answer', { p_session: g.uid, p_answers: [{ item: (await result(g, 'Granola')).uid, answer: 'yes' }] }); assert.equal(stock(granola), 6);
  });
  await check('two open counts cannot take the same loss twice', async () => {
    const a = await start(), b = await start(); await enter(a, 'Gum', 5); await wait(); await enter(b, 'Gum', 5);
    for (const x of [a, b]) await rpc('ct_submit', { p_session: x.uid });
    await rpc('ct_answer', { p_session: b.uid, p_answers: [{ item: (await result(b, 'Gum')).uid, answer: 'yes' }] });
    assert.equal((await result(a, 'Gum')).superseded, true); assert.equal((await rpc('ct_answer', { p_session: a.uid, p_answers: [{ item: (await result(a, 'Gum')).uid, answer: 'yes' }] })).applied, 0); assert.equal(stock(gum), 5);
  });
  await check('write-ins: an item from the catalog, and a new one kept to finish later', async () => {
    const w = await start(), soda = product('Soda', 'Clear', 9, { category: 'Drinks' });
    let x = await rpc('ct_add_item', { p_session: w.uid, p_item: randomUUID(), p_barcode: 'B-Soda' }); assert.equal(x.items.at(-1).name, 'Soda'); assert.equal(x.items.at(-1).placeholder, false);
    assert.equal(await refused('ct_add_item', { p_session: w.uid, p_item: randomUUID(), p_barcode: 'B-Soda' }), 'already_on_sheet');
    x = await rpc('ct_add_item', { p_session: w.uid, p_item: randomUUID(), p_name: 'Mystery Bar' }); await enter(x, 'Mystery Bar', 4); await enter(x, 'Soda', 9); await rpc('ct_submit', { p_session: w.uid });
    await rpc('ct_answer', { p_session: w.uid, p_answers: [{ item: (await result(x, 'Mystery Bar')).uid, answer: 'yes' }] });
    const m = db.prepare("SELECT * FROM products WHERE name = 'Mystery Bar'").get(); assert.equal(m.stock_qty, 4); assert.match(m.barcode, /^COUNT-/); assert.equal(stock(soda), 9);
    assert.deepEqual((await rpc('ct_shrink', { p_from: '2000-01-01', p_to: '2000-01-02' })).flagged.map((f) => f.name), ['Mystery Bar']);
  });
  await check('not counted lately, and cancelled counts post nothing', async () => {
    const n = db.prepare('SELECT COUNT(*) n FROM count_adjustments').get().n, l = await start({ options: { which: 'not_counted', days: 30 } }).catch((e) => e);
    assert.match(String(l), /no_items/); const d = await start(); await enter(d, 'Gum', 1); await rpc('ct_cancel', { p_session: d.uid }); assert.equal(await refused('ct_submit', { p_session: d.uid }), 'count_closed'); assert.equal(stock(gum), 5); assert.equal(db.prepare('SELECT COUNT(*) n FROM count_adjustments').get().n, n);
  });
  await check('shrink = counts plus manual changes with a shrink reason, and nothing else', async () => {
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }), to = new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10), sums = async () => { const r = await rpc('ct_shrink', { p_from: day, p_to: to }); return C.summarizeShrink(r.lines, r.sales, day, to, r.timezone); };
    const before = await sums(); assert.equal(before.units + 0, 0 - db.prepare('SELECT SUM(delta_units) n FROM count_adjustments').get().n);
    await ok('products:adjustStock', gum, -2, { code: 'damaged', note: 'Wet box' }); await ok('products:adjustStock', gum, -1, 'moved to office'); await ok('products:adjustStock', gum, 4, { code: 'other' });
    const after = await sums(); assert.equal(after.units, before.units + 2); assert.equal(after.cost, before.cost + 4); assert.equal(after.reason.find((g) => g.key === 'Damaged').units, 2); assert.equal(stock(gum), 6);
    db.prepare("INSERT INTO transactions (id, cashier_id, subtotal, tax_rate, tax_amount, total, payment_method, payment_status, created_at) VALUES (900, ?, 100, 0, 0, 100, 'cash', 'completed', ?)").run(mgr.id, require(path.join(D, 'main/utils/time')).nowCT());
    db.prepare('INSERT INTO transaction_items (transaction_id, product_id, qty, unit_price, line_total) VALUES (900, ?, 20, 5, 100)').run(gum);
    db.prepare("INSERT INTO other_register_sales VALUES ('reg-2', ?, 300, ?)").run(day, JSON.stringify([{ category: 'Snacks', revenue: 300 }]));
    const s2 = await sums(); assert.equal(s2.sales, 400); assert.equal(s2.percent, Math.round((s2.cost / 400) * 1e4) / 100); assert.equal(s2.category.find((g) => g.key === 'Snacks').percent != null, true);
  });
  await check('offline: a count answered in the app and pulled here changes stock once, whatever arrives first', async () => {
    const o = await start(); await enter(o, 'Pretzels', 9); await rpc('ct_submit', { p_session: o.uid }); const i = (await result(o, 'Pretzels')).uid, at = new Date().toISOString();
    const mv = { movement_uid: i, product_id: 77, barcode: 'B-Pretzels', delta: -3, reason: 'count', register_id: 'staff-app', created_at: at }, adj = { uid: i, session_uid: o.uid, product_id: 77, barcode: 'B-Pretzels', item_name: 'Pretzels', delta_units: -3, counted_units: 9, counted_at: at, reason_code: 'count_correction', posted_at: at, source: 'staff_app' };
    sync.applyStockMovement(mv, db); sync.applyCountRow('count_adjustments', adj, db); sync.applyStockMovement(mv, db); assert.equal(stock(pretzels), 9);
    assert.equal((await rpc('ct_answer', { p_session: o.uid, p_answers: [{ item: i, answer: 'yes' }] })).applied, 0); assert.equal(stock(pretzels), 9);
    sync.applyCountSession({ uid: o.uid, status: 'completed', approved_by_name: 'Olive' }, db); sync.applyCountSession({ uid: o.uid, status: 'counting' }, db); assert.equal((await rpc('ct_session', { p_session: o.uid })).status, 'completed');
  });
  await check('a count made in the app can be finished here', async () => {
    const uid = randomUUID(), item = randomUUID(), ph = randomUUID(), at = new Date().toISOString().replace('Z', '+00:00'); await wait();
    sync.applyCountSession({ uid, category_name: 'Snacks', status: 'counting', options: {}, generated_at: at, snapshot_taken_at: at, generated_by_name: 'Mel' }, db);
    sync.applyCountRow('count_session_items', { uid: item, session_uid: uid, product_id: 4, barcode: 'B-Gum', item_name: 'Gum', sort_index: 1, expected_base_units_at_snapshot: 6, unit_cost_snapshot: 2, unit_price_snapshot: 5, snapshot_at: at, write_in: false, placeholder: false }, db);
    sync.applyCountRow('count_session_items', { uid: ph, session_uid: uid, barcode: 'COUNT-NEW1', item_name: 'From the phone', category: 'Snacks', sort_index: 2, expected_base_units_at_snapshot: 0, unit_cost_snapshot: 0, unit_price_snapshot: 0, snapshot_at: at, write_in: true, placeholder: true }, db);
    assert.ok(db.prepare("SELECT 1 FROM products WHERE barcode = 'COUNT-NEW1'").get());
    sell(gum, 1); await wait(); const w = await rpc('ct_session', { p_session: uid }); await enter(w, 'Gum', 3); await rpc('ct_submit', { p_session: uid }); assert.equal((await result(w, 'Gum')).difference, -2);
  });
  await check('results can be switched off for managers; the owner always sees them', async () => {
    db.prepare("INSERT INTO role_permissions VALUES ('manager', 'view_variance', 0), ('manager', 'approve_count', 0)").run();
    assert.equal(await refused('ct_results', { p_session: s.uid }), 'forbidden'); assert.equal(await refused('ct_answer', { p_session: s.uid, p_answers: [] }), 'forbidden'); assert.ok(!JSON.stringify(await rpc('ct_sessions')).includes('net_cost'));
    signIn(owner); assert.ok(await rpc('ct_results', { p_session: s.uid }));
  });
  await check('what is queued fits the cloud tables', () => {
    const { TABLES } = require(path.join(D, 'shared/contract')); let n = 0;
    for (const t of ['count_sessions', 'count_session_items', 'count_entries', 'count_reviews', 'count_adjustments']) for (const row of queue(t)) { n++; for (const k of Object.keys(row)) assert.ok(TABLES[t].includes(k), `${t}.${k}`); }
    if (!n) console.log('        (cloud address not configured here, queueing skipped)'); else assert.equal(queue('stock_movements').filter((m) => m.reason === 'count').length, db.prepare("SELECT COUNT(*) n FROM stock_movements WHERE reason = 'count' AND register_id IS NOT 'staff-app'").get().n);
  });
  await check('migration 026 rolls back and reapplies', () => {
    const { rollbackMigration, runMigrations } = require(path.join(D, 'main/db/migrations')), Database = require('better-sqlite3'), m = new Database(':memory:'); const n = () => m.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'count\\_%' ESCAPE '\\' AND type = 'table'").get().n;
    require(path.join(D, 'main/db/schema')).initSchema(m); runMigrations(m); assert.equal(n(), 5); rollbackMigration(m, 26); assert.equal(n(), 0); runMigrations(m); assert.equal(n(), 5);
  });
});
