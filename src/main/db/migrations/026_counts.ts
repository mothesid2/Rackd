import type Database from 'better-sqlite3';
import type { Migration } from './index';

/** Count sheets, entries, answers and stock corrections. Same columns as the cloud tables (migration 106). */
export const migration026: Migration = {
  id: 26,
  name: 'counts',

  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS count_sessions (
        uid TEXT PRIMARY KEY, location_id TEXT, category_uid TEXT, category_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'generated', options TEXT NOT NULL DEFAULT '{}',
        generated_by TEXT, generated_by_name TEXT, generated_at TEXT NOT NULL, snapshot_taken_at TEXT NOT NULL, snapshot_register TEXT, approved_by TEXT, approved_by_name TEXT, approved_at TEXT
      );
      CREATE TABLE IF NOT EXISTS count_session_items (
        uid TEXT PRIMARY KEY, session_uid TEXT NOT NULL, product_id INTEGER, barcode TEXT, item_name TEXT NOT NULL, category TEXT, vendor TEXT, pack_name TEXT, pack_units INTEGER, sort_index INTEGER NOT NULL,
        expected_base_units_at_snapshot INTEGER NOT NULL DEFAULT 0, unit_cost_snapshot REAL NOT NULL DEFAULT 0, unit_price_snapshot REAL NOT NULL DEFAULT 0, snapshot_at TEXT NOT NULL,
        write_in INTEGER NOT NULL DEFAULT 0, placeholder INTEGER NOT NULL DEFAULT 0,
        snapshot_seq INTEGER                              -- last stock movement in the snapshot; null when another device took it
      );
      CREATE INDEX IF NOT EXISTS idx_count_items_session ON count_session_items(session_uid);
      CREATE INDEX IF NOT EXISTS idx_count_items_barcode ON count_session_items(barcode);
      CREATE TABLE IF NOT EXISTS count_entries (
        uid TEXT PRIMARY KEY, session_uid TEXT NOT NULL, item_uid TEXT NOT NULL, entry_type TEXT NOT NULL CHECK (entry_type IN ('count', 'recount')),
        counted_base_units INTEGER CHECK (counted_base_units IS NULL OR (counted_base_units >= 0 AND typeof(counted_base_units) = 'integer')),
        entered_by TEXT, entered_by_name TEXT, entered_at TEXT NOT NULL, device_id TEXT, source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_count_entries_session ON count_entries(session_uid, item_uid);
      CREATE TABLE IF NOT EXISTS count_reviews (
        uid TEXT PRIMARY KEY, session_uid TEXT NOT NULL, item_uid TEXT NOT NULL, answer TEXT NOT NULL CHECK (answer IN ('yes', 'no')), expected INTEGER NOT NULL, counted INTEGER NOT NULL, delta INTEGER NOT NULL,
        reason_code TEXT, note TEXT, answered_by TEXT, answered_by_name TEXT, answered_at TEXT NOT NULL, device_id TEXT, source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_count_reviews_session ON count_reviews(session_uid, item_uid);
      -- uid = the count item (and its stock movement), so one item of a count is applied at most once
      CREATE TABLE IF NOT EXISTS count_adjustments (
        uid TEXT PRIMARY KEY, session_uid TEXT, product_id INTEGER, barcode TEXT, item_name TEXT NOT NULL, category TEXT, vendor TEXT, delta_units INTEGER NOT NULL, counted_units INTEGER, counted_at TEXT,
        unit_cost REAL NOT NULL DEFAULT 0, unit_price REAL NOT NULL DEFAULT 0, reason_code TEXT NOT NULL DEFAULT 'count_correction', note TEXT, posted_at TEXT NOT NULL, posted_by TEXT, posted_by_name TEXT, source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_count_adjustments_posted ON count_adjustments(posted_at);
      CREATE INDEX IF NOT EXISTS idx_count_adjustments_barcode ON count_adjustments(barcode, counted_at);
      -- sales of the store's other registers, for shrink as a percent of sales
      CREATE TABLE IF NOT EXISTS other_register_sales (register_id TEXT NOT NULL, business_date TEXT NOT NULL, net REAL NOT NULL, by_category TEXT NOT NULL, PRIMARY KEY (register_id, business_date));
    `);
    for (const t of ['count_entries', 'count_reviews', 'count_adjustments']) {
      for (const op of ['UPDATE', 'DELETE']) db.exec(`CREATE TRIGGER IF NOT EXISTS trg_${t}_no_${op.toLowerCase()} BEFORE ${op} ON ${t} BEGIN SELECT RAISE(ABORT, '${t} is append-only'); END;`);
    }
  },

  down(db: Database.Database) {
    for (const t of ['other_register_sales', 'count_adjustments', 'count_reviews', 'count_entries', 'count_session_items', 'count_sessions']) db.exec(`DROP TABLE IF EXISTS ${t}`);
  },
};
