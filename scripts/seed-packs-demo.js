// Adds three demo products with packs to a register database: a liquor case of 12, a cigarette carton of 10 inside a
// master case of 50 cartons, and a cigarillo box of 15. Safe to run twice.
//   npx electron scripts/seed-packs-demo.js <path to the register database>
// The path is required so this can never write to a real register by accident.
const path = require('path');
const { randomUUID } = require('crypto');

const DEMO = [
  { barcode: 'DEMO-LIQ-1', name: 'Demo Bourbon 750ml', category: 'Liquor', price: 24.99, cost: 16.5, stock: 40,
    packs: [{ name: 'Case', units_per_pack: 12, barcode: 'DEMO-LIQ-1-CS', price: 275, cost: 198, is_default_receiving: true, is_sellable: true }] },
  { barcode: 'DEMO-CIG-1', name: 'Demo Cigarettes Red', category: 'Cigarettes', price: 9.49, cost: 7.1, stock: 137,
    packs: [
      { key: 'carton', name: 'Carton', units_per_pack: 10, barcode: 'DEMO-CIG-1-CT', price: 89.99, cost: 71, is_default_receiving: true, is_sellable: true },
      { name: 'Master case', units_per_pack: 500, inner: 'carton', inner_qty: 50, barcode: 'DEMO-CIG-1-MC', cost: 3550, is_sellable: false },
    ] },
  { barcode: 'DEMO-CGR-1', name: 'Demo Cigarillos 2-pack', category: 'Cigars', price: 1.99, cost: 1.05, stock: 52,
    packs: [{ name: 'Box', units_per_pack: 15, barcode: 'DEMO-CGR-1-BX', price: 26.99, cost: 15.75, is_default_receiving: true, is_sellable: true }] },
];

function seed(db) {
  const { savePacks } = require('../dist/main/packs');
  const ids = {};
  for (const d of DEMO) {
    let row = db.prepare('SELECT id FROM products WHERE barcode = ?').get(d.barcode);
    if (!row) row = { id: Number(db.prepare('INSERT INTO products (name, barcode, category, price, cost, stock_qty, is_taxable) VALUES (?,?,?,?,?,?,1)')
      .run(d.name, d.barcode, d.category, d.price, d.cost, d.stock).lastInsertRowid) };
    ids[d.barcode] = row.id;
    if (db.prepare('SELECT 1 FROM product_packs WHERE product_id = ? AND is_active = 1').get(row.id)) continue;
    const keys = Object.fromEntries(d.packs.filter((p) => p.key).map((p) => [p.key, randomUUID()]));
    savePacks(db, row.id, d.packs.map(({ key, inner, ...p }) => ({ ...p, uid: key ? keys[key] : randomUUID(), inner_pack_uid: inner ? keys[inner] : null })));
  }
  return ids;
}
module.exports = { seed, DEMO };

if (require.main === module || (process.argv[1] && path.resolve(process.argv[1]) === __filename)) {
  const file = process.argv[2];
  if (!file) { console.error('Usage: npx electron scripts/seed-packs-demo.js <path to the register database>'); process.exit(1); }
  const Database = require('better-sqlite3');
  const db = new Database(file, { fileMustExist: true });
  console.log('Seeded', seed(db));
  db.close();
  process.exit(0);
}
