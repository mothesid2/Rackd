// Adds neutral demo items from three vendors, a count that waits for answers and some shrink to a register database. Safe to run twice.
//   npx electron scripts/seed-counts-demo.js <path to the register database>
const path = require('path');
const ITEMS = [['Snacks', 'Prairie Foods', ['Trail Mix 6 oz', 'Pretzel Twists', 'Granola Bar, Honey', 'Roasted Almonds', 'Rice Crackers'], 1.35], ['Snacks', 'Northside Distributing', ['Popcorn, Sea Salt', 'Tortilla Chips', 'Fruit Leather'], 0.95], ['Snacks', 'Harbor Goods', ['Dark Chocolate Bar', 'Mints, Tin', 'Sunflower Seeds'], 1.8], ['Snacks', null, ['Local Cookies'], 2.2], ['Drinks', 'Harbor Goods', ['Sparkling Water', 'Iced Tea', 'Orange Juice'], 0.8]];
function seed(db) {
  if (db.prepare("SELECT 1 FROM products WHERE barcode LIKE 'DEMO-CNT-%'").get()) return;
  const D = path.join(__dirname, '..', 'dist'), C = require(path.join(D, 'main/counts')), { randomUUID } = require('crypto'); let n = 0;
  for (const c of ['Snacks', 'Drinks']) db.prepare('INSERT OR IGNORE INTO categories (uid, name) VALUES (?, ?)').run(randomUUID(), c);
  for (const [cat, vendor, names, cost] of ITEMS) for (const name of names) db.prepare('INSERT INTO products (barcode, name, category, vendor, price, cost, stock_qty) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`DEMO-CNT-${++n}`, name, cat, vendor, Math.round(cost * 220) / 100, cost, 10 + ((n * 7) % 23));
  db.prepare("INSERT INTO product_packs (uid, product_id, product_barcode, name, units_per_pack, is_default_receiving) SELECT ?, id, barcode, 'Case', 12, 1 FROM products WHERE barcode = 'DEMO-CNT-1'").run(randomUUID());
  const by = { uid: '', name: 'Pat Doe' }, off = { 'DEMO-CNT-1': -5, 'DEMO-CNT-4': -2, 'DEMO-CNT-7': 3, 'DEMO-CNT-9': -6 };
  const count = (cat) => { const c = C.generateCount(db, by, { p_session: randomUUID(), p_category: cat, p_options: { which: 'all' } }); C.enterCounts(db, by, { p_session: c.uid, p_entries: c.items.map((i) => ({ uid: randomUUID(), item: i.uid, type: 'count', units: db.prepare('SELECT stock_qty n FROM products WHERE barcode = ?').get(i.barcode).n + (off[i.barcode] ?? 0) })) }); C.submitCount(db, c.uid); return c; };
  off['DEMO-CNT-13'] = -4; const done = count('Drinks'); C.answerCount(db, by, { p_session: done.uid, p_answers: C.countResults(db, done.uid).items.filter((i) => i.difference).map((i) => ({ item: i.uid, answer: 'yes', reason: 'shrink_unexplained' })) });
  count('Snacks'); C.generateCount(db, by, { p_session: randomUUID(), p_category: 'Drinks', p_options: { which: 'all' } });
  const p = db.prepare("SELECT id FROM products WHERE barcode = 'DEMO-CNT-3'").get(); C.recordStockLoss(db, by, p.id, -3, 'expired', 'Past date');
}
module.exports = { seed };
if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('database path required'); process.exit(1); }
  const db = new (require('better-sqlite3'))(file); seed(db); db.close(); console.log('demo counts added'); process.exit(0);
}
