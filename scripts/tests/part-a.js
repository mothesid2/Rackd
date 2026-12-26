const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { db, check, call, ok, run, addUser, signIn, D } = require('./_harness');
const C = require(path.join(D, 'shared/packs'));
const P = require(path.join(D, 'main/packs'));
const sync = require(path.join(D, 'main/supabase/sync'));
require(path.join(D, 'main/ipc/products')).registerProductHandlers();
require(path.join(D, 'main/ipc/packs')).registerPackHandlers();
require(path.join(D, 'main/ipc/invoices')).registerInvoiceHandlers();
require(path.join(D, 'main/ipc/transactions')).registerTransactionHandlers();

const stock = (id) => db.prepare('SELECT stock_qty FROM products WHERE id=?').get(id).stock_qty;
const product = (name, barcode, price, cost, extra = {}) => Number(db.prepare(
  'INSERT INTO products (name, barcode, price, cost, stock_qty, category, is_taxable) VALUES (?,?,?,?,?,?,?)'
).run(name, barcode, price, cost, extra.stock || 0, extra.category || 'Snacks', 1).lastInsertRowid);
const sale = (items, extra = {}) => {
  const subtotal = C.round2(items.reduce((s, i) => s + i.line_total, 0));
  const tax = C.round2(subtotal * 0.0825);
  return call('transactions:create', { items, subtotal, tax_rate: 0.0825, tax_amount: tax, discount_amount: 0, total: C.round2(subtotal + tax), payment_method: 'cash', ...extra });
};
const packItem = (pid, pack, unit, n, extra = {}) => ({ product_id: pid, ...C.packLine(pack, unit, n), ...extra });

run(async () => {
  const mgr = addUser('pat', 'manager', '4321'), cashier = addUser('sam', 'cashier', '1111');
  signIn(mgr);

  console.log('pack math:');
  await check('base units, split, text and rounding', () => {
    assert.equal(C.toBaseUnits(3, 12), 36);
    assert.equal(C.toBaseUnits(2, 12, 5), 29);
    assert.deepEqual(C.splitUnits(29, 12), { packs: 2, loose: 5 });
    assert.equal(C.formatStock(36, { name: 'Case', units_per_pack: 12 }), '36 units (3 cases, 0 loose)');
    assert.equal(C.formatStock(17, { name: 'Box', units_per_pack: 15 }), '17 units (1 box, 2 loose)');
    assert.equal(C.formatStock(1, null), '1 unit');
    assert.equal(C.unitCostFromPack(100, 12), 8.3333);
    assert.equal(C.packsToOrder(25, 12), 3);
    assert.equal(C.packLabel({ name: 'Case', units_per_pack: 12 }), 'Case of 12');
    assert.equal(C.packLabel({ name: '12-pack', units_per_pack: 12 }), '12-pack');
  });
  await check('fractions, negatives and text are refused', () => {
    for (const bad of [1.5, -1, 'abc', NaN]) assert.throws(() => C.toBaseUnits(bad, 12));
    assert.throws(() => C.toBaseUnits(1, 12, 0.5));
  });
  await check('nested pack must equal inner quantity times inner size', () => {
    const carton = { uid: 'c', name: 'Carton', units_per_pack: 10 };
    assert.deepEqual(C.validatePacks([carton, { uid: 'm', name: 'Master case', units_per_pack: 500, inner_pack_uid: 'c', inner_qty: 50 }]), []);
    assert.equal(C.validatePacks([carton, { uid: 'm', name: 'Master case', units_per_pack: 480, inner_pack_uid: 'c', inner_qty: 50 }]).length, 1);
    assert.ok(C.validatePacks([{ uid: 'x', name: 'One', units_per_pack: 1 }]).length);
    assert.ok(C.validatePacks([{ uid: 'x', name: 'Half', units_per_pack: 2.5 }]).length);
  });
  await check('quantity break takes the best tier and never raises the price', () => {
    const b = [{ min_qty: 6, unit_price: 9 }, { min_qty: 12, unit_price: 8 }];
    assert.equal(C.breakPrice(10, 5, b), 10); assert.equal(C.breakPrice(10, 6, b), 9); assert.equal(C.breakPrice(10, 30, b), 8);
    assert.equal(C.breakPrice(7, 30, b), 7);
  });

  console.log('packs on an item:');
  const water = product('Spring Water', '100', 10, 7);
  const gum = product('Mint Gum', '200', 8, 5, { stock: 60 });
  let waterCase, carton;
  await check('manager defines any structure; pack rows queue for sync', async () => {
    waterCase = (await ok('packs:save', water, [{ name: 'Case', units_per_pack: 12, barcode: '100C', cost: 84, price: 110, is_default_receiving: true, is_sellable: true }], [{ min_qty: 6, unit_price: 9 }])).packs[0];
    const cartonUid = 'aaaaaaaa-0000-4000-8000-000000000001';
    carton = (await ok('packs:save', gum, [
      { uid: cartonUid, name: 'Carton', units_per_pack: 10, barcode: '200C', price: 75, is_sellable: true, is_default_receiving: true },
      { name: 'Master case', units_per_pack: 500, inner_pack_uid: cartonUid, inner_qty: 50, is_sellable: false },
    ])).packs[0];
    const q = db.prepare("SELECT payload FROM sync_queue WHERE table_name='product_packs' AND record_id=?").get(waterCase.uid);
    const payload = JSON.parse(q.payload);
    assert.equal(payload.product_barcode, '100'); assert.equal('product_id' in payload, false); assert.equal(payload.is_sellable, true);
  });
  await check('employees cannot edit packs', async () => {
    signIn(cashier);
    const r = await call('packs:save', water, []);
    signIn(mgr);
    assert.equal(r.success, false); assert.equal(P.listPacks(db, water).length, 1);
  });
  await check('a barcode already in use is refused both ways', async () => {
    assert.match((await call('packs:save', water, [{ ...waterCase, barcode: '200' }])).error, /already used by Mint Gum/);
    assert.match((await call('packs:save', water, [{ ...waterCase, barcode: '200C' }])).error, /already used/);
    assert.match((await call('products:add', { name: 'Clash', barcode: '100C', price: 1, cost: 1, stock_qty: 0, low_stock_threshold: 1 })).error, /already belongs to a pack/);
    assert.match((await call('products:update', gum, { barcode: '100C' })).error, /already used/);
  });
  await check('scan: item barcode wins, then pack', async () => {
    assert.equal((await ok('products:getByBarcode', '100')).product.pack, undefined);
    const hit = (await ok('products:getByBarcode', '100C')).product;
    assert.equal(hit.id, water); assert.equal(hit.pack.units_per_pack, 12);
    db.prepare("INSERT INTO products (name, barcode, price) VALUES ('Old item with same code','200C-X',1)").run();
    db.prepare("UPDATE products SET barcode='100C' WHERE barcode='200C-X'").run();
    assert.equal((await ok('products:getByBarcode', '100C')).product.pack, undefined);
    db.prepare("DELETE FROM products WHERE barcode='100C'").run();
  });

  console.log('receiving:');
  await check('3 cases of 12 add 36 units and set the unit cost', async () => {
    const r = await ok('invoices:create', { supplier: 'Drinks Co', items: [{ product_id: water, pack_uid: waterCase.uid, pack_qty: 3, loose: 0, pack_cost: 100 }] });
    assert.equal(stock(water), 36);
    assert.equal(db.prepare('SELECT cost FROM products WHERE id=?').get(water).cost, 8.3333);
    assert.equal(C.formatStock(stock(water), C.defaultPack(P.listPacks(db, water))), '36 units (3 cases, 0 loose)');
    assert.equal(db.prepare('SELECT total_cost FROM invoices WHERE id=?').get(r.id).total_cost, 300);
    assert.equal(r.flagged.length, 1, '7.00 to 8.33 is over 10 percent');
    const m = db.prepare("SELECT * FROM stock_movements WHERE product_id=? AND reason='receive'").get(water);
    assert.equal(m.delta, 36); assert.equal(m.pack_uid, waterCase.uid); assert.equal(m.pack_qty, 3);
    assert.equal(P.listPacks(db, water)[0].cost, 100);
  });
  await check('open case: 2 cases + 5 loose = 29', async () => {
    const r = await ok('invoices:create', { supplier: 'Drinks Co', items: [{ product_id: water, pack_uid: waterCase.uid, pack_qty: 2, loose: 5, pack_cost: 100 }] });
    assert.equal(stock(water), 65); assert.equal(r.flagged.length, 0);
  });
  await check('fractional receiving is refused and changes nothing', async () => {
    const r = await call('invoices:create', { supplier: 'X', items: [{ product_id: water, pack_uid: waterCase.uid, pack_qty: 1.5, pack_cost: 100 }] });
    assert.equal(r.success, false); assert.equal(stock(water), 65);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM invoices WHERE supplier='X'").get().n, 0);
  });
  await check('single-unit receiving still works as before', async () => {
    await ok('invoices:create', { supplier: 'Y', items: [{ product_id: gum, qty_received: 4, unit_cost: 5.05 }] });
    assert.equal(stock(gum), 64);
  });

  console.log('selling:');
  let cartonSale;
  await check('one carton takes 10 packs off stock with exact tax and line total', async () => {
    const before = stock(gum);
    cartonSale = await sale([packItem(gum, carton, 8, 1)]);
    assert.ok(cartonSale.success, cartonSale.error);
    assert.equal(stock(gum), before - 10);
    const li = db.prepare('SELECT * FROM transaction_items WHERE transaction_id=?').get(cartonSale.id);
    assert.equal(li.qty, 10); assert.equal(li.line_total, 75); assert.equal(li.pack_name, 'Carton'); assert.equal(li.pack_qty, 1); assert.equal(li.units_per_pack, 10);
    assert.equal(db.prepare('SELECT tax_amount FROM transactions WHERE id=?').get(cartonSale.id).tax_amount, 6.19);
  });
  await check('pack fields travel only on pack lines', async () => {
    const plain = await sale([{ product_id: gum, qty: 1, unit_price: 8, line_total: 8 }]);
    assert.ok(plain.success, plain.error);
    const id = db.prepare('SELECT id FROM transaction_items WHERE transaction_id=?').get(plain.id).id;
    const p1 = JSON.parse(db.prepare("SELECT payload FROM sync_queue WHERE table_name='transaction_items' AND record_id=?").get(String(id)).payload);
    assert.equal('pack_uid' in p1, false);
    const cid = db.prepare('SELECT id FROM transaction_items WHERE transaction_id=?').get(cartonSale.id).id;
    const p2 = JSON.parse(db.prepare("SELECT payload FROM sync_queue WHERE table_name='transaction_items' AND record_id=?").get(String(cid)).payload);
    assert.equal(p2.pack_qty, 1); assert.equal(p2.qty, 10);
  });
  await check('a pack price or quantity break is not a price override; another price is', async () => {
    db.prepare("DELETE FROM employee_permissions").run();
    signIn(cashier);
    assert.ok((await sale([packItem(water, waterCase, 10, 1)])).success);
    assert.ok((await sale([{ product_id: water, qty: 6, unit_price: 9, line_total: 54 }])).success);
    assert.equal((await sale([{ product_id: water, qty: 5, unit_price: 9, line_total: 45 }])).needsOverride, true);
    assert.equal((await sale([packItem(water, waterCase, 10, 1, {}), ].map((i) => ({ ...i, line_total: 50, unit_price: 50 / 12 })))).needsOverride, true);
    signIn(mgr);
  });
  await check('the database pack size decides: a stale screen is refused', async () => {
    const before = stock(water);
    const r = await sale([{ ...packItem(water, waterCase, 10, 1), qty: 6 }]);
    assert.equal(r.success, false); assert.equal(stock(water), before);
    const master = P.listPacks(db, gum)[1];
    assert.match((await sale([packItem(gum, master, 8, 1)])).error, /not set up for sale/);
  });

  console.log('returns:');
  await check('a carton and loose packs on one receipt return separately', async () => {
    const s = await sale([packItem(gum, carton, 8, 1), { product_id: gum, qty: 2, unit_price: 8, line_total: 16 }]);
    const items = (await ok('transactions:lookupReceipt', String(s.id))).receipt.items;
    assert.deepEqual(items.map((i) => i.refundable_qty), [10, 2]);
    const before = stock(gum);
    const back = { product_id: gum, qty: -10, unit_price: 7.5, line_total: -75, pack_uid: carton.uid, original_item_id: items[0].transaction_item_id };
    signIn(cashier);
    const r = await sale([back], { original_txn_id: s.id });
    signIn(mgr);
    assert.ok(r.success, r.error);
    assert.equal(stock(gum), before + 10);
    const li = db.prepare('SELECT * FROM transaction_items WHERE transaction_id=?').get(r.id);
    assert.equal(li.pack_qty, -1);
    assert.deepEqual((await ok('transactions:lookupReceipt', String(s.id))).receipt.items.map((i) => i.refundable_qty), [0, 2]);
    assert.match((await sale([back], { original_txn_id: s.id })).error, /More units returned/);
  });
  await check('voiding a carton sale puts 10 packs back', async () => {
    const before = stock(gum);
    const s = await sale([packItem(gum, carton, 8, 1)]);
    await ok('transactions:delete', s.id);
    assert.equal(stock(gum), before);
  });

  console.log('adjusting, reordering, reports:');
  await check('adjust by pack; fractions refused', async () => {
    const before = stock(water);
    await ok('products:adjustStock', water, -12, 'Damaged', undefined, { uid: waterCase.uid, qty: -1 });
    assert.equal(stock(water), before - 12);
    assert.equal((await call('products:adjustStock', water, 0.5, '')).success, false);
  });
  await check('reorder rounds up to whole packs', async () => {
    db.prepare('UPDATE products SET low_stock_threshold = 500 WHERE id = ?').run(water);
    const row = (await ok('products:reorderReport', 30)).reorder.find((r) => r.id === water);
    assert.ok(row); assert.equal(row.suggested_packs, Math.ceil(row.suggested_qty / 12));
  });
  await check('reports split units and packs and total the same', async () => {
    const r = await ok('packs:reports', { start: '2000-01-01', end: '2100-01-01' });
    const g = r.sales.filter((x) => x.name === 'Mint Gum');
    assert.equal(g.length, 2);
    assert.equal(g.reduce((s, x) => s + x.units, 0), db.prepare('SELECT SUM(qty) n FROM transaction_items WHERE product_id=?').get(gum).n);
    assert.equal(r.receiving.filter((x) => x.pack_name).length, 2);
    assert.equal((await ok('packs:costTrend', water)).rows.length, 2);
  });
  await check('CSV import adds, updates in place and reports bad rows', async () => {
    const csv = `${C.PACK_CSV_HEADER}\n200,Display box,20,200B,,140,no,yes\n200,Carton,10,200C,48,76,yes,yes\n999,Case,12,,,,,\n100,"Half, case",2.5,,,,,\n`;
    const r = await ok('packs:importCSV', csv);
    assert.equal(r.imported, 2); assert.equal(r.errors.length, 2);
    const packs = P.listPacks(db, gum);
    assert.equal(packs.length, 3); assert.equal(packs.find((p) => p.name === 'Carton').uid, carton.uid); assert.equal(packs.find((p) => p.name === 'Carton').price, 76);
  });
  await check('removing a used pack keeps its history', async () => {
    assert.ok((await ok('packs:history', carton.uid)).count > 0);
    await ok('packs:save', gum, P.listPacks(db, gum).filter((p) => p.name === 'Display box'));
    assert.equal(P.listPacks(db, gum).length, 1);
    assert.equal(db.prepare('SELECT pack_name FROM transaction_items WHERE pack_uid=? LIMIT 1').get(carton.uid).pack_name, 'Carton');
  });

  console.log('sync:');
  await check('a pack movement applies once however often it arrives', () => {
    const before = stock(water);
    const row = { movement_uid: 'mv-1', barcode: '100', delta: 24, reason: 'receive', register_id: 'other', pack_uid: waterCase.uid, pack_qty: 2, created_at: new Date().toISOString() };
    sync.applyStockMovement(row, db); sync.applyStockMovement(row, db);
    assert.equal(stock(water), before + 24);
    assert.equal(db.prepare("SELECT pack_qty FROM stock_movements WHERE movement_uid='mv-1'").get().pack_qty, 2);
  });
  await check('a pack from another register attaches by item barcode, and an unsent local edit wins', () => {
    db.prepare("UPDATE sync_queue SET synced = 1").run();
    sync.applyPack({ uid: 'far-1', product_barcode: '100', name: 'Pallet', units_per_pack: 1200, is_active: true, is_sellable: false, updated_at: new Date().toISOString() }, db);
    assert.ok(P.listPacks(db, water).some((p) => p.uid === 'far-1'));
    P.savePacks(db, water, P.listPacks(db, water).map((p) => (p.uid === 'far-1' ? { ...p, name: 'Big pallet' } : p)));
    sync.applyPack({ uid: 'far-1', product_barcode: '100', name: 'Pallet', units_per_pack: 1200, is_active: true, updated_at: new Date().toISOString() }, db);
    assert.equal(P.listPacks(db, water).find((p) => p.uid === 'far-1').name, 'Big pallet');
  });
  await check('packs follow an item whose barcode changes', async () => {
    await ok('products:update', water, { barcode: '101' });
    assert.ok(P.listPacks(db, water).length >= 2);
    assert.equal((await ok('products:getByBarcode', '100C')).product.barcode, '101');
  });

  await check('demo products seed once with a nested carton and master case', () => {
    const { seed } = require('../seed-packs-demo');
    const ids = seed(db);
    seed(db);
    const packs = P.listPacks(db, ids['DEMO-CIG-1']);
    assert.deepEqual(packs.map((p) => p.units_per_pack), [10, 500]);
    assert.equal(packs[1].inner_pack_uid, packs[0].uid);
    assert.equal(P.listPacks(db, ids['DEMO-LIQ-1'])[0].units_per_pack, 12); assert.equal(P.listPacks(db, ids['DEMO-CGR-1'])[0].units_per_pack, 15);
  });

  console.log('screens:');
  await check('browser copy of the shared code is current', () => {
    const { build, TARGETS } = require('../build-core-browser');
    const out = build();
    for (const t of TARGETS) assert.equal(fs.readFileSync(t, 'utf8').replace(/\r\n/g, '\n'), out, path.relative(process.cwd(), t));
  });
  await check('checkout: rebates count base units, packs skip breaks and group promos', () => {
    const html = fs.readFileSync(path.join(D, '../src/renderer/pos/index.html'), 'utf8').replace(/\r\n/g, '\n');
    const fn = (name) => { const i = html.indexOf(`function ${name}(`); let d = 0, j = html.indexOf('{', i); do { if (html[j] === '{') d++; if (html[j] === '}') d--; j++; } while (d); return html.slice(i, j); };
    const src = ['round2', 'priceLine', 'lineBaseUnits', 'rebateMatchUnits', 'computeRebate', 'groupPromoUnits'].map(fn).join('\n');
    const pos = new Function('RackdCore', 'cart', `${src}; return { priceLine, computeRebate, groupPromoUnits };`);
    const breaks = [{ min_qty: 2, unit_price: 5 }];
    const cart = [{ barcode: '200', qty: 1, base_price: 8, pack_uid: 'c', units_per_pack: 10, packs: [{ uid: 'c', units_per_pack: 10, price: 75 }], qty_breaks: breaks, pricing_group_uid: 'g' }];
    const p = pos(C, cart);
    p.priceLine(cart[0]);
    assert.equal(cart[0].line_total, 75);
    const c = p.computeRebate({ qualifying_skus: ['200'], qualifying_quantity: 2, discount_type: 'flat', discount_amount: 0.5 });
    assert.equal(c.units, 10); assert.equal(c.discount, 2.5);
    assert.equal(p.computeRebate({ qualifying_skus: ['200'], qualifying_quantity: 10, discount_type: 'flat', discount_amount: 5 }).discount, 5);
    assert.equal(p.groupPromoUnits({ pricing_group_uid: 'g' }).length, 0);
    const loose = [{ barcode: '200', qty: 3, base_price: 8, qty_breaks: breaks, pricing_group_uid: 'g' }];
    const q = pos(C, loose);
    q.priceLine(loose[0]);
    assert.equal(loose[0].line_total, 15); assert.equal(q.groupPromoUnits({ pricing_group_uid: 'g' }).length, 0);
  });
  await check('migration 024 rolls back and reapplies', () => {
    const { rollbackMigration, runMigrations } = require(path.join(D, 'main/db/migrations'));
    const Database = require('better-sqlite3');
    const m = new Database(':memory:');
    require(path.join(D, 'main/db/schema')).initSchema(m); runMigrations(m);
    rollbackMigration(m, 24);
    assert.equal(m.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='product_packs'").get().n, 0);
    runMigrations(m);
    assert.equal(m.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='product_packs'").get().n, 1);
  });
});
