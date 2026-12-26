import { createHash } from 'crypto';
import type Database from 'better-sqlite3';
import { DateTime } from 'luxon';
import { businessDayBounds, currentBusinessDate, nowCT } from './utils/time';
import { enqueueSync, getLocationId, getTenantId, localCashierName } from './supabase/sync';
import { isSupabaseConfigured } from './supabase/client';
import type { DailySales, SalesEvent, SalesTotals } from '../shared/sales';

const BACKFILL_DAYS = 45, MAX_EVENTS = 300;

export interface VoidedSale { id: number; created_at: string | null; total: number; cashier_id: number | null }
export function recordVoid(db: Database.Database, sale: VoidedSale, voidedBy: number | null): void {
  db.prepare('INSERT INTO voided_sales (transaction_id, sold_at, total, cashier_name, voided_by_name, voided_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sale.id, sale.created_at, sale.total, sale.cashier_id == null ? null : localCashierName(db, sale.cashier_id), voidedBy == null ? null : localCashierName(db, voidedBy), nowCT());
  // the day the sale was on has to be published again
  if (sale.created_at) db.prepare('DELETE FROM daily_sales_sent WHERE business_date IN (?, ?)')
    .run(sale.created_at.slice(0, 10), DateTime.fromISO(sale.created_at.slice(0, 10)).minus({ days: 1 }).toISODate());
}

const round = (n: number) => Math.round(n * 100) / 100;
/** Same sums as the X and Z reports (buildFullReport), for any window. */
function totalsBetween(db: Database.Database, start: string, end: string): SalesTotals {
  const r = db.prepare(`
    SELECT COALESCE(SUM(subtotal + discount_amount), 0) AS gross, COALESCE(SUM(discount_amount), 0) AS discounts, COALESCE(SUM(subtotal), 0) AS net,
           COALESCE(SUM(tax_amount), 0) AS tax, COALESCE(SUM(total), 0) AS total,
           COALESCE(SUM(CASE WHEN payment_method='cash' THEN total ELSE 0 END), 0) AS cash, COALESCE(SUM(CASE WHEN payment_method='card' THEN total ELSE 0 END), 0) AS card,
           COALESCE(SUM(CASE WHEN payment_method='split' THEN total ELSE 0 END), 0) AS split, COALESCE(SUM(CASE WHEN order_source='online' THEN total ELSE 0 END), 0) AS online,
           COUNT(*) AS count
      FROM transactions WHERE created_at >= ? AND created_at < ? AND payment_status = 'completed'`).get(start, end) as SalesTotals;
  for (const k of Object.keys(r) as (keyof SalesTotals)[]) r[k] = round(r[k]);
  return r;
}
/** drawer_log holds both SQLite UTC text and ISO text. */
function instant(at: string): string {
  return (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at) ? DateTime.fromSQL(at, { zone: 'utc' }) : DateTime.fromISO(at)).toUTC().toISO() as string;
}

export function buildDailySales(db: Database.Database, date: string): DailySales {
  const { start, end } = businessDayBounds(date, db);
  const from = DateTime.fromISO(start).toUTC().toISO() as string, to = DateTime.fromISO(end).toUTC().toISO() as string;
  const inDay = (at: string) => at >= from && at < to;

  const refunds = db.prepare(`SELECT id, created_at, total, cashier_id, original_txn_id FROM transactions
     WHERE created_at >= ? AND created_at < ? AND payment_status = 'completed' AND (original_txn_id IS NOT NULL OR total < 0)`).all(start, end) as
    { id: number; created_at: string; total: number; cashier_id: number | null; original_txn_id: number | null }[];
  const voids = db.prepare('SELECT * FROM voided_sales WHERE voided_at >= ? AND voided_at < ?').all(start, end) as
    { transaction_id: number; total: number; cashier_name: string | null; voided_by_name: string | null; voided_at: string; sold_at: string | null }[];
  // one day either side in local text, then compared as instants
  const drawer = (db.prepare("SELECT cashier_name, event, amount, note, created_at FROM drawer_log WHERE event IN ('manual_open', 'cash_drop') AND substr(created_at, 1, 10) BETWEEN date(?, '-1 day') AND date(?, '+2 day')")
    .all(date, date) as { cashier_name: string | null; event: string; amount: number; note: string | null; created_at: string }[])
    .map((d) => ({ ...d, at: instant(d.created_at) })).filter((d) => inDay(d.at));
  const drops = drawer.filter((d) => d.event === 'cash_drop'), opens = drawer.filter((d) => d.event === 'manual_open');

  const events: SalesEvent[] = [
    ...refunds.map((r) => ({ kind: 'refund' as const, at: instant(r.created_at), by: r.cashier_id == null ? null : localCashierName(db, r.cashier_id), amount: round(Math.abs(r.total)), note: r.original_txn_id ? `Sale #${r.original_txn_id}` : null, ref: r.id })),
    ...voids.map((v) => ({ kind: 'void' as const, at: instant(v.voided_at), by: v.voided_by_name, amount: round(v.total), note: v.cashier_name ? `Rung by ${v.cashier_name}` : null, ref: v.transaction_id })),
    ...opens.map((d) => ({ kind: 'no_sale' as const, at: d.at, by: d.cashier_name, amount: 0, note: d.note, ref: null })),
    ...drops.map((d) => ({ kind: 'cash_drop' as const, at: d.at, by: d.cashier_name, amount: round(d.amount), note: d.note, ref: null })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, MAX_EVENTS);

  const zs = db.prepare('SELECT report_json FROM z_reports WHERE generated_at >= ? AND generated_at < ? ORDER BY id').all(start, end) as { report_json: string | null }[];
  return {
    totals: totalsBetween(db, start, end),
    refunds: { count: refunds.length, amount: round(refunds.reduce((s, r) => s + Math.abs(r.total), 0)) },
    voids: { count: voids.length, amount: round(voids.reduce((s, v) => s + v.total, 0)) },
    no_sales: opens.length,
    cash_drops: { count: drops.length, amount: round(drops.reduce((s, d) => s + d.amount, 0)) },
    by_category: (db.prepare(`SELECT COALESCE(p.category, ti.category, 'Uncategorized') AS category, SUM(ti.qty) AS qty, SUM(ti.line_total) AS revenue
        FROM transaction_items ti LEFT JOIN products p ON ti.product_id = p.id JOIN transactions t ON ti.transaction_id = t.id
       WHERE t.created_at >= ? AND t.created_at < ? AND t.payment_status = 'completed' GROUP BY 1 ORDER BY revenue DESC`).all(start, end) as DailySales['by_category']).map((c) => ({ ...c, revenue: round(c.revenue) })),
    by_hour: (db.prepare(`SELECT CAST(substr(created_at, 12, 2) AS INTEGER) AS hour, COUNT(*) AS count, SUM(total) AS revenue FROM transactions
       WHERE created_at >= ? AND created_at < ? AND payment_status = 'completed' GROUP BY 1 ORDER BY 1`).all(start, end) as DailySales['by_hour']).map((h) => ({ ...h, revenue: round(h.revenue) })),
    z: zs.flatMap(({ report_json }) => {
      if (!report_json) return [];
      const r = JSON.parse(report_json) as Record<string, number> & { generated_at: string; shift_opened_at: string; by_hour?: unknown[] };
      const printed: SalesTotals = {
        gross: round(r.gross_sales), discounts: round(r.discount_total), net: round(r.gross_sales - r.discount_total), tax: round(r.tax_total), total: round(r.net_sales),
        cash: round(r.cash_total), card: round(r.card_total), split: round(r.split_total), online: round(r.online_total ?? 0), count: r.sale_count,
      };
      // the store-wide Z comes from the cloud and has no hourly breakdown
      const covers = r.sale_count > 0 && !r.by_hour?.length ? 'store' as const : 'register' as const;
      return [{ generated_at: instant(r.generated_at), opened_at: instant(r.shift_opened_at), covers, printed, on_file: totalsBetween(db, r.shift_opened_at, r.generated_at) }];
    }),
    events, generated_at: new Date().toISOString(),
  };
}

/** Queues one row per business day whose figures changed since it was last sent. Sending a day again replaces it. */
export function publishDailySales(db: Database.Database): number {
  if (!isSupabaseConfigured() || !getLocationId(db)) return 0;
  const today = currentBusinessDate(db);
  const sent = new Map((db.prepare('SELECT business_date, hash FROM daily_sales_sent').all() as { business_date: string; hash: string }[]).map((r) => [r.business_date, r.hash]));
  let n = 0;
  for (let back = 0; back < BACKFILL_DAYS; back++) {
    const date = DateTime.fromISO(today).minus({ days: back }).toISODate() as string;
    if (back > 1 && sent.has(date)) continue;
    const { generated_at, ...figures } = buildDailySales(db, date);
    const hash = createHash('sha256').update(JSON.stringify(figures)).digest('hex');
    if (sent.get(date) === hash) continue;
    db.transaction(() => {
      if (enqueueSync('daily_sales', date, 'update', { tenant_id: getTenantId(db), business_date: date, payload: { ...figures, generated_at } }, db)) {
        db.prepare('INSERT INTO daily_sales_sent (business_date, hash) VALUES (?, ?) ON CONFLICT(business_date) DO UPDATE SET hash = excluded.hash').run(date, hash);
        n++;
      }
    })();
  }
  return n;
}
