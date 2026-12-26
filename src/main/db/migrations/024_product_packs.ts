import type Database from 'better-sqlite3';
import type { Migration } from './index';

type Cols = Record<string, string>;

export const PACK_COLUMNS: Record<string, Cols> = {
  stock_movements: { pack_uid: 'TEXT', pack_qty: 'INTEGER' },
  invoice_items: {
    pack_uid: 'TEXT', pack_name: 'TEXT', pack_qty: 'INTEGER', units_per_pack: 'INTEGER', loose_qty: 'INTEGER',
    pack_cost: 'REAL', prev_unit_cost: 'REAL', cost_flagged: 'INTEGER NOT NULL DEFAULT 0', cost_reviewed_at: 'TEXT',
  },
  transaction_items: {
    pack_uid: 'TEXT', pack_name: 'TEXT', pack_qty: 'INTEGER', units_per_pack: 'INTEGER', original_item_id: 'INTEGER',
  },
};

export function addColumns(db: Database.Database, table: string, cols: Cols): void {
  const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  for (const [name, type] of Object.entries(cols)) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

export function dropColumns(db: Database.Database, table: string, cols: Cols): void {
  const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  for (const name of Object.keys(cols)) if (have.has(name)) db.exec(`ALTER TABLE ${table} DROP COLUMN ${name}`);
}

export const migration024: Migration = {
  id: 24,
  name: 'product_packs',

  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS product_packs (
        uid                  TEXT PRIMARY KEY,
        product_id           INTEGER,            -- this register's product id (advisory)
        product_barcode      TEXT,               -- cross-register product identity
        name                 TEXT NOT NULL,
        units_per_pack       INTEGER NOT NULL CHECK (units_per_pack >= 2 AND typeof(units_per_pack) = 'integer'),
        barcode              TEXT,               -- the pack's own barcode
        cost                 REAL,
        price                REAL,
        is_default_receiving INTEGER NOT NULL DEFAULT 0,
        is_sellable          INTEGER NOT NULL DEFAULT 1,
        sort_order           INTEGER NOT NULL DEFAULT 0,
        inner_pack_uid       TEXT,
        inner_qty            INTEGER,
        is_active            INTEGER NOT NULL DEFAULT 1,
        updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_product_packs_product ON product_packs(product_id);
      CREATE INDEX IF NOT EXISTS idx_product_packs_product_barcode ON product_packs(product_barcode);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_product_packs_barcode ON product_packs(barcode) WHERE is_active = 1 AND barcode IS NOT NULL;

      CREATE TABLE IF NOT EXISTS product_qty_breaks (
        uid             TEXT PRIMARY KEY,
        product_id      INTEGER,
        product_barcode TEXT,
        min_qty         INTEGER NOT NULL CHECK (min_qty >= 2),
        unit_price      REAL NOT NULL CHECK (unit_price >= 0),
        is_active       INTEGER NOT NULL DEFAULT 1,
        updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_qty_breaks_product ON product_qty_breaks(product_id);
      CREATE INDEX IF NOT EXISTS idx_qty_breaks_product_barcode ON product_qty_breaks(product_barcode);
    `);
    for (const [t, cols] of Object.entries(PACK_COLUMNS)) addColumns(db, t, cols);
  },

  down(db: Database.Database) {
    for (const [t, cols] of Object.entries(PACK_COLUMNS)) dropColumns(db, t, cols);
    db.exec(`DROP TABLE IF EXISTS product_qty_breaks; DROP TABLE IF EXISTS product_packs;`);
  },
};
