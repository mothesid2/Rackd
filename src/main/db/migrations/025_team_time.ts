import type Database from 'better-sqlite3';
import type { Migration } from './index';
import { addColumns, dropColumns } from './024_product_packs';

const TIME_COLUMNS = { source: 'TEXT', notes: 'TEXT', flags: "TEXT NOT NULL DEFAULT '[]'", edited_at: 'TEXT' };

/** Breaks, edits with a reason, role permissions, voided sales and the daily sales rows already sent. */
export const migration025: Migration = {
  id: 25,
  name: 'team_time',

  up(db: Database.Database) {
    addColumns(db, 'time_clock', TIME_COLUMNS);
    db.exec(`
      CREATE TABLE IF NOT EXISTS time_breaks (
        uid        TEXT PRIMARY KEY,
        entry_uid  TEXT NOT NULL,
        start_at   TEXT NOT NULL,
        end_at     TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_time_breaks_entry ON time_breaks(entry_uid);

      -- append only
      CREATE TABLE IF NOT EXISTS time_entry_edits (
        uid            TEXT PRIMARY KEY,
        entry_uid      TEXT NOT NULL,
        employee_uid   TEXT NOT NULL,
        edited_by      TEXT,
        edited_by_name TEXT,
        edited_at      TEXT NOT NULL,
        old_value      TEXT,
        new_value      TEXT,
        reason         TEXT NOT NULL CHECK (length(trim(reason)) >= 3)
      );
      CREATE TRIGGER IF NOT EXISTS trg_time_entry_edits_no_update BEFORE UPDATE ON time_entry_edits BEGIN SELECT RAISE(ABORT, 'time_entry_edits is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS trg_time_entry_edits_no_delete BEFORE DELETE ON time_entry_edits BEGIN SELECT RAISE(ABORT, 'time_entry_edits is append-only'); END;

      CREATE TABLE IF NOT EXISTS role_permissions (
        role           TEXT NOT NULL,
        permission_key TEXT NOT NULL,
        is_granted     INTEGER NOT NULL,
        PRIMARY KEY (role, permission_key)
      );

      -- voiding a sale removes it, so what was voided is kept here
      CREATE TABLE IF NOT EXISTS voided_sales (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id INTEGER NOT NULL,
        sold_at        TEXT,
        total          REAL NOT NULL,
        cashier_name   TEXT,
        voided_by_name TEXT,
        voided_at      TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_sales_sent (business_date TEXT PRIMARY KEY, hash TEXT NOT NULL);
    `);
  },

  down(db: Database.Database) {
    db.exec(`DROP TABLE IF EXISTS daily_sales_sent; DROP TABLE IF EXISTS voided_sales; DROP TABLE IF EXISTS role_permissions;
      DROP TABLE IF EXISTS time_entry_edits; DROP TABLE IF EXISTS time_breaks;`);
    dropColumns(db, 'time_clock', TIME_COLUMNS);
  },
};
