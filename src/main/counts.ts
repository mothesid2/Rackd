// Inventory counts on the register. Same functions, arguments and answers as the ct_ cloud functions (migration 106), so the
// counts panel works on either. Everything here runs without a connection and syncs later.
import type Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import { DateTime } from 'luxon';
import { chooseItems, compareCount, countTotals, needsAnswer, STOCK_REASONS, type CountOptions, type CountResult, type ShrinkLine, type ShrinkSales } from '../shared/counts';
import { businessDayBounds, getBusinessTZ, nowCT } from './utils/time';
import { enqueueCountRow, enqueueCountSession, enqueueInventorySnapshot, enqueueStockMovement, getLocationId, getRegisterId } from './supabase/sync';

export interface Person { uid: string; name: string }
type Row = Record<string, unknown>;
interface Session { uid: string; location_id: string | null; category_name: string; status: string; generated_by_name: string | null; generated_at: string; snapshot_taken_at: string; snapshot_register: string | null; approved_by_name: string | null; approved_at: string | null }
interface Item { uid: string; session_uid: string; product_id: number | null; barcode: string | null; item_name: string; category: string | null; vendor: string | null; pack_name: string | null; pack_units: number | null; sort_index: number; expected_base_units_at_snapshot: number; unit_cost_snapshot: number; unit_price_snapshot: number; snapshot_at: string; write_in: number; placeholder: number; snapshot_seq: number | null }
interface Compared extends Omit<CountResult, 'counted' | 'expected' | 'difference'> { counted: number | null; expected: number | null; difference: number; counted_at: string | null; product_id: number | null }
const STATUS = ['generated', 'counting', 'review', 'cancelled', 'completed'];

function insert(db: Database.Database, table: string, row: Row): boolean {
  const cols = Object.keys(row);
  const done = db.prepare(`INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`).run(row).changes > 0;
  if (done) enqueueCountRow(table, row, db);
  return done;
}
function open(db: Database.Database, uid: string): Session {
  const s = db.prepare('SELECT * FROM count_sessions WHERE uid = ?').get(uid) as Session | undefined;
  if (!s) throw new Error('count_not_found');
  return s;
}
function setStatus(db: Database.Database, uid: string, status: string, by?: Person): void {
  const s = open(db, uid);
  if (STATUS.indexOf(status) <= STATUS.indexOf(s.status)) return;
  db.prepare('UPDATE count_sessions SET status = ?, approved_by = ?, approved_by_name = ?, approved_at = ? WHERE uid = ?').run(status, by?.uid || null, by?.name ?? null, status === 'completed' ? new Date().toISOString() : null, uid);
  enqueueCountSession(uid, db);
}
/** This store's own product for a count line. Other registers number their products differently, so the barcode decides. */
function productOf(db: Database.Database, i: Pick<Item, 'barcode' | 'product_id'>): number | null {
  if (i.barcode) return (db.prepare('SELECT id FROM products WHERE barcode = ?').get(i.barcode) as { id: number } | undefined)?.id ?? null;
  return i.product_id;
}
interface Moved { id: number; delta: number; at: number }
function movements(db: Database.Database, i: Pick<Item, 'uid' | 'barcode' | 'product_id'>): Moved[] {
  const rows = (i.barcode ? db.prepare('SELECT rowid AS id, delta, created_at FROM stock_movements WHERE barcode = ? AND movement_uid <> ?').all(i.barcode, i.uid)
    : db.prepare('SELECT rowid AS id, delta, created_at FROM stock_movements WHERE barcode IS NULL AND product_id = ? AND movement_uid <> ?').all(i.product_id, i.uid)) as { id: number; delta: number; created_at: string }[];
  return rows.map((r) => ({ id: r.id, delta: r.delta, at: Date.parse(r.created_at) }));
}
const sum = (list: Moved[]) => list.reduce((s, m) => s + m.delta, 0);

function compare(db: Database.Database, session: string): Compared[] {
  const items = db.prepare('SELECT * FROM count_session_items WHERE session_uid = ? ORDER BY sort_index').all(session) as Item[];
  const newest = new Map<string, { units: number | null; at: string }>();
  for (const e of db.prepare('SELECT item_uid, entry_type, counted_base_units, entered_at FROM count_entries WHERE session_uid = ?').all(session) as { item_uid: string; entry_type: string; counted_base_units: number | null; entered_at: string }[]) {
    const k = `${e.item_uid}:${e.entry_type}`, old = newest.get(k);
    if (!old || Date.parse(e.entered_at) >= Date.parse(old.at)) newest.set(k, { units: e.counted_base_units, at: e.entered_at });
  }
  const applied = db.prepare('SELECT reason_code, note FROM count_adjustments WHERE uid = ?'), answered = db.prepare("SELECT * FROM count_reviews WHERE item_uid = ? ORDER BY answer = 'yes' DESC, answered_at LIMIT 1");
  const newer = db.prepare('SELECT counted_at FROM count_adjustments WHERE barcode = ? AND session_uid IS NOT NULL AND uid <> ?');
  return items.map((i) => {
    const c = newest.get(`${i.uid}:count`), r = newest.get(`${i.uid}:recount`), used = r?.units != null ? r : c?.units != null ? c : null, at = used ? Date.parse(used.at) : 0;
    const before = used ? sum(movements(db, i).filter((m) => m.at <= at && (i.snapshot_seq != null ? m.id > i.snapshot_seq : m.at > Date.parse(i.snapshot_at)))) : 0;
    const x = compareCount(i.expected_base_units_at_snapshot, before, c?.units ?? null, r?.units ?? null), v = answered.get(i.uid) as { answer: 'yes' | 'no'; expected: number; counted: number; reason_code: string | null; note: string | null } | undefined, a = applied.get(i.uid) as { reason_code: string } | undefined;
    const counted = v?.counted ?? x?.counted ?? null, expected = v?.expected ?? x?.expected ?? null;
    return {
      uid: i.uid, name: i.item_name, vendor: i.vendor, category: i.category ?? '', barcode: i.barcode, product_id: i.product_id, pack_name: i.pack_name, pack_units: i.pack_units, sort_index: i.sort_index, write_in: !!i.write_in, placeholder: !!i.placeholder,
      count: c?.units ?? null, recount: r?.units ?? null, counted, counted_at: used?.at ?? null, expected, difference: counted != null && expected != null ? counted - expected : 0,
      unit_cost: i.unit_cost_snapshot, unit_price: i.unit_price_snapshot, answer: a ? 'yes' : v?.answer ?? null, reason_code: a?.reason_code ?? v?.reason_code ?? null, note: v?.note ?? null,
      superseded: !!used && !!i.barcode && (newer.all(i.barcode, i.uid) as { counted_at: string }[]).some((n) => Date.parse(n.counted_at) >= at),
    };
  });
}
function finish(db: Database.Database, uid: string, by?: Person): void {
  if (open(db, uid).status === 'review' && !compare(db, uid).some((r) => r.counted != null && needsAnswer(r))) setStatus(db, uid, 'completed', by);
}
const head = (s: Session) => ({ uid: s.uid, location_id: s.location_id, category: s.category_name, status: s.status, generated_by_name: s.generated_by_name, generated_at: s.generated_at, approved_by_name: s.approved_by_name, approved_at: s.approved_at });

export function countSessions(db: Database.Database, args: { p_limit?: number }, results: boolean) {
  const list = db.prepare("SELECT * FROM count_sessions ORDER BY status IN ('generated', 'counting', 'review') DESC, generated_at DESC LIMIT ?").all(Math.min(args.p_limit ?? 50, 200)) as Session[];
  return list.map((s) => {
    const n = db.prepare('SELECT (SELECT COUNT(*) FROM count_session_items WHERE session_uid = @u) AS total, (SELECT COUNT(DISTINCT item_uid) FROM count_entries WHERE session_uid = @u) AS counted').get({ u: s.uid }) as { total: number; counted: number };
    const t = results && s.status === 'completed' ? countTotals(compare(db, s.uid).filter((r) => r.counted != null) as CountResult[]) : null;
    return { ...head(s), ...n, ...(t ? { off: t.off, net_units: t.net, net_cost: t.net_cost } : {}) };
  }).sort((a, b) => Date.parse(b.generated_at) - Date.parse(a.generated_at));
}
/** For counting screens and the printed sheet: no expected quantity, no cost, no price. */
export function countSession(db: Database.Database, uid: string) {
  const packs = db.prepare('SELECT barcode FROM product_packs WHERE product_barcode = ? AND is_active = 1 AND barcode IS NOT NULL');
  return { ...head(open(db, uid)), items: compare(db, uid).map((r) => ({
    uid: r.uid, name: r.name, vendor: r.vendor, barcode: r.barcode, pack_name: r.pack_name, pack_units: r.pack_units, sort_index: r.sort_index, write_in: r.write_in, placeholder: r.placeholder, count: r.count, recount: r.recount,
    codes: r.barcode ? [r.barcode, ...(packs.all(r.barcode) as { barcode: string }[]).map((p) => p.barcode)] : [],
  })) };
}
interface Stock { id: number; barcode: string | null; name: string; category: string | null; vendor: string | null; on_hand: number; cost: number; price: number; last_counted_at: string | null; has_variants: number }
const STOCK = `SELECT p.id, p.barcode, p.name, p.category, p.vendor, p.stock_qty AS on_hand, p.cost, p.price, EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) AS has_variants,
  (SELECT MAX(e.entered_at) FROM count_session_items i JOIN count_entries e ON e.item_uid = i.uid WHERE e.counted_base_units IS NOT NULL AND (i.barcode = p.barcode OR (p.barcode IS NULL AND i.barcode IS NULL AND i.product_id = p.id))) AS last_counted_at FROM products p`;
function itemRow(db: Database.Database, session: string, p: Stock, sort: number, at: string, uid: string, writeIn: boolean): Row {
  const k = db.prepare('SELECT name, units_per_pack FROM product_packs WHERE is_active = 1 AND (product_id = ? OR product_barcode = ?) ORDER BY is_default_receiving DESC, sort_order, units_per_pack LIMIT 1').get(p.id, p.barcode) as { name: string; units_per_pack: number } | undefined;
  return {
    uid, session_uid: session, product_id: p.id, barcode: p.barcode || null, item_name: p.name, category: p.category || null, vendor: p.vendor?.trim() || null, pack_name: k?.name ?? null, pack_units: k?.units_per_pack ?? null, sort_index: sort,
    expected_base_units_at_snapshot: p.on_hand, unit_cost_snapshot: p.cost || 0, unit_price_snapshot: p.price || 0, snapshot_at: at, write_in: writeIn ? 1 : 0, placeholder: 0, snapshot_seq: (db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM stock_movements').get() as { n: number }).n,
  };
}
export function generateCount(db: Database.Database, by: Person, args: { p_session: string; p_category: string; p_options?: CountOptions }) {
  if (db.prepare('SELECT 1 FROM count_sessions WHERE uid = ?').get(args.p_session)) return countSession(db, args.p_session);
  const o: CountOptions = args.p_options ?? { which: 'all' }, category = String(args.p_category ?? '').trim();
  if (!['all', 'in_stock', 'not_counted', 'random'].includes(o.which)) throw new Error('options_invalid');
  const at = new Date().toISOString(), all = db.prepare(`${STOCK} WHERE trim(COALESCE(p.category, '')) = ? COLLATE NOCASE`).all(category) as Stock[], chosen = chooseItems(all.filter((p) => !p.has_variants), o);
  if (!chosen.length) throw new Error('no_items');
  const row = { uid: args.p_session, location_id: getLocationId(db), category_uid: (db.prepare('SELECT uid FROM categories WHERE name = ? COLLATE NOCASE').get(category) as { uid: string } | undefined)?.uid ?? null, category_name: category, status: 'generated',
    options: JSON.stringify(o), generated_by: by.uid || null, generated_by_name: by.name, generated_at: at, snapshot_taken_at: at, snapshot_register: getRegisterId(db) };
  db.prepare(`INSERT INTO count_sessions (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map((c) => '@' + c).join(', ')})`).run(row);
  enqueueCountSession(row.uid, db);
  chosen.forEach((p, n) => insert(db, 'count_session_items', itemRow(db, row.uid, p, n + 1, at, randomUUID(), false)));
  return { ...countSession(db, row.uid), left_out: all.filter((p) => p.has_variants).map((p) => p.name) };
}
export function enterCounts(db: Database.Database, by: Person, args: { p_session: string; p_entries: { uid: string; item: string; type: string; units: number | null; at?: string }[] }) {
  const s = open(db, args.p_session);
  for (const e of args.p_entries) {
    if (db.prepare('SELECT 1 FROM count_entries WHERE uid = ?').get(e.uid)) continue;
    if (s.status === 'completed' || s.status === 'cancelled') throw new Error('count_closed');
    if (!db.prepare('SELECT 1 FROM count_session_items WHERE uid = ? AND session_uid = ?').get(e.item, s.uid)) throw new Error('item_not_found');
    // after submitting, only a recount of an item that is still open
    if (s.status === 'review' && (e.type !== 'recount' || db.prepare('SELECT 1 FROM count_reviews WHERE item_uid = ?').get(e.item))) throw new Error('count_submitted');
    if (e.units != null && (!Number.isInteger(e.units) || e.units < 0 || e.units > 10_000_000)) throw new Error('units_invalid');
    insert(db, 'count_entries', { uid: e.uid, session_uid: s.uid, item_uid: e.item, entry_type: e.type, counted_base_units: e.units ?? null, entered_by: by.uid || null, entered_by_name: by.name, entered_at: new Date().toISOString(), device_id: getRegisterId(db), source: 'pos' });
  }
  if (s.status === 'generated' && args.p_entries.length) setStatus(db, s.uid, 'counting');
  if (s.status === 'review') finish(db, s.uid, by);
  return { counted: (db.prepare('SELECT COUNT(DISTINCT item_uid) AS n FROM count_entries WHERE session_uid = ?').get(s.uid) as { n: number }).n };
}
/** Creates the product for a line written in by hand, to be finished later. Its stock is whatever has been posted for it. */
export function addPlaceholder(db: Database.Database, i: { barcode: string; name: string; category: string | null }): number {
  const have = db.prepare('SELECT id FROM products WHERE barcode = ?').get(i.barcode) as { id: number } | undefined;
  if (have) return have.id;
  const stock = Math.max(0, (db.prepare('SELECT COALESCE(SUM(delta), 0) AS n FROM stock_movements WHERE barcode = ?').get(i.barcode) as { n: number }).n);
  const id = Number(db.prepare('INSERT INTO products (barcode, name, category, price, cost, stock_qty, created_at, updated_at) VALUES (?, ?, ?, 0, 0, ?, ?, ?)').run(i.barcode, i.name, i.category ?? '', stock, nowCT(), nowCT()).lastInsertRowid);
  enqueueInventorySnapshot(id, 'manual', db);
  return id;
}
export function addToCount(db: Database.Database, args: { p_session: string; p_item: string; p_barcode?: string | null; p_name?: string | null }) {
  const s = open(db, args.p_session), code = args.p_barcode?.trim() || null, name = args.p_name?.trim().slice(0, 120) || '';
  if (db.prepare('SELECT 1 FROM count_session_items WHERE uid = ?').get(args.p_item)) return countSession(db, s.uid);
  if (s.status !== 'generated' && s.status !== 'counting') throw new Error('count_submitted');
  if (code && db.prepare('SELECT 1 FROM count_session_items WHERE session_uid = ? AND barcode = ?').get(s.uid, code)) throw new Error('already_on_sheet');
  let p = code ? (db.prepare(`${STOCK} WHERE p.barcode = ?`).get(code) as Stock | undefined) : undefined; const fresh = !p;
  if (!p) {
    if (!name) throw new Error('name_required');
    const id = addPlaceholder(db, { barcode: code ?? `COUNT-${args.p_item.replace(/-/g, '').slice(0, 10).toUpperCase()}`, name, category: s.category_name });
    p = db.prepare(`${STOCK} WHERE p.id = ?`).get(id) as Stock;
  }
  const n = (db.prepare('SELECT COALESCE(MAX(sort_index), 0) + 1 AS n FROM count_session_items WHERE session_uid = ?').get(s.uid) as { n: number }).n;
  insert(db, 'count_session_items', { ...itemRow(db, s.uid, p, n, new Date().toISOString(), args.p_item, true), placeholder: fresh ? 1 : 0 });
  return countSession(db, s.uid);
}
export function submitCount(db: Database.Database, uid: string) {
  const s = open(db, uid);
  if (s.status === 'cancelled') throw new Error('count_closed');
  if (s.status === 'generated' || s.status === 'counting') {
    if (!compare(db, uid).some((r) => r.counted != null)) throw new Error('nothing_counted');
    setStatus(db, uid, 'review'); finish(db, uid);
  }
  return { status: open(db, uid).status };
}
export function cancelCount(db: Database.Database, uid: string) {
  if (open(db, uid).status === 'completed' || db.prepare('SELECT 1 FROM count_adjustments WHERE session_uid = ?').get(uid)) throw new Error('count_closed');
  setStatus(db, uid, 'cancelled');
  return { status: 'cancelled' };
}
export function countResults(db: Database.Database, uid: string) {
  const s = open(db, uid);
  if (s.status !== 'review' && s.status !== 'completed') throw new Error('not_submitted');
  const all = compare(db, uid);
  return { ...head(s), not_counted: all.filter((r) => r.counted == null).length, reasons: countSettings(db).reasons, items: all.filter((r) => r.counted != null).map(({ product_id: _p, ...r }) => r) };
}
export function answerCount(db: Database.Database, by: Person, args: { p_session: string; p_answers: { uid?: string; item: string; answer: string; reason?: string | null; note?: string | null }[] }) {
  const s = open(db, args.p_session); let applied = 0;
  if (s.status !== 'review' && s.status !== 'completed') throw new Error(s.status === 'cancelled' ? 'count_closed' : 'not_submitted');
  const rows = new Map(compare(db, s.uid).map((r) => [r.uid, r]));
  for (const a of args.p_answers) {
    const r = rows.get(a.item), now = new Date().toISOString();
    if (a.answer !== 'yes' && a.answer !== 'no') throw new Error('answer_invalid');
    if (!r) throw new Error('item_not_found');
    if (r.counted == null || r.expected == null || !needsAnswer(r)) continue;                        // answered already, or nothing to change
    const reason = a.reason?.trim().slice(0, 40) || 'count_correction', note = a.note?.trim().slice(0, 300) || null;
    r.answer = a.answer;                                                                             // the same item twice in one call
    insert(db, 'count_reviews', { uid: a.uid ?? randomUUID(), session_uid: s.uid, item_uid: r.uid, answer: a.answer, expected: r.expected, counted: r.counted, delta: r.difference, reason_code: reason, note, answered_by: by.uid || null, answered_by_name: by.name, answered_at: now, device_id: getRegisterId(db), source: 'pos' });
    if (a.answer === 'no') continue;
    if (!insert(db, 'count_adjustments', { uid: r.uid, session_uid: s.uid, product_id: r.product_id, barcode: r.barcode, item_name: r.name, category: r.category || null, vendor: r.vendor, delta_units: r.difference, counted_units: r.counted, counted_at: r.counted_at,
      unit_cost: r.unit_cost, unit_price: r.unit_price, reason_code: reason, note, posted_at: now, posted_by: by.uid || null, posted_by_name: by.name, source: 'pos' })) continue;
    applied++;
    const id = productOf(db, r);
    if (id == null) continue;
    // on hand = the counted number plus whatever moved after it was counted
    const since = sum(movements(db, r).filter((m) => m.at > Date.parse(r.counted_at as string)));
    db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?').run(Math.max(0, r.counted + since), nowCT(), id);
    enqueueStockMovement(id, r.difference, 'count', db, null, { uid: r.uid, at: r.counted_at as string });
    enqueueInventorySnapshot(id, 'manual', db);
  }
  finish(db, s.uid, by);
  return { applied, status: open(db, s.uid).status };
}

// ---------------------------------------------------------------- shrink
export function countSettings(db: Database.Database): { thresholds: Record<string, number>; reasons: string[] | null } {
  const v = (db.prepare("SELECT value FROM settings WHERE key = 'count_settings'").get() as { value: string } | undefined)?.value, s = v ? JSON.parse(v) : {};
  return { thresholds: s.thresholds ?? {}, reasons: s.reasons ?? null };
}
/** A manual stock change with a shrink reason. Other changes are ordinary stock movements and are not shrink. */
export function recordStockLoss(db: Database.Database, by: Person, productId: number, delta: number, reason: string, note: string | null): boolean {
  if (!STOCK_REASONS.some(([code]) => code === reason)) return false;
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as { barcode: string | null; name: string; category: string | null; vendor: string | null; cost: number; price: number } | undefined;
  return !!p && insert(db, 'count_adjustments', { uid: randomUUID(), session_uid: null, product_id: productId, barcode: p.barcode || null, item_name: p.name, category: p.category || null, vendor: p.vendor || null, delta_units: delta, counted_units: null, counted_at: null,
    unit_cost: p.cost || 0, unit_price: p.price || 0, reason_code: reason, note: note?.trim().slice(0, 300) || null, posted_at: new Date().toISOString(), posted_by: by.uid || null, posted_by_name: by.name, source: 'pos' });
}
/** Rows for summarizeShrink(): every posted correction, and net sales per day of all registers of the store. */
export function shrinkRows(db: Database.Database, args: { p_from: string; p_to: string }) {
  const { p_from: from, p_to: to } = args, zone = getBusinessTZ(), start = DateTime.fromISO(from, { zone }), end = DateTime.fromISO(to, { zone }), days = end.diff(start, 'days').days;
  if (!(days >= 0) || days > 741) throw new Error('range_too_long');
  const lines = (db.prepare('SELECT posted_at AS at, delta_units AS delta, unit_cost, unit_price, item_name AS name, category, vendor, reason_code, session_uid IS NOT NULL AS from_count FROM count_adjustments ORDER BY posted_at').all() as (Omit<ShrinkLine, 'from_count'> & { from_count: number })[])
    .filter((l) => Date.parse(l.at) >= start.toMillis() && Date.parse(l.at) < end.toMillis()).map((l) => ({ ...l, from_count: !!l.from_count }));
  // the hour a business day starts moves early sales to the day before, as in the daily sales rows
  const shift = DateTime.fromISO(businessDayBounds(from, db).start, { zone }).diff(start, 'minutes').minutes, sales = new Map<string, ShrinkSales>();
  const day = (at: string) => DateTime.fromISO(at, { zone }).minus({ minutes: shift }).toISODate() as string;
  const get = (d: string) => { let s = sales.get(d); if (!s) sales.set(d, (s = { date: d, net: 0, by_category: [] })); return s; };
  const a = businessDayBounds(from, db).start, b = businessDayBounds(to, db).start;
  for (const t of db.prepare("SELECT created_at, subtotal FROM transactions WHERE created_at >= ? AND created_at < ? AND payment_status = 'completed'").iterate(a, b) as Iterable<{ created_at: string; subtotal: number }>) get(day(t.created_at)).net += t.subtotal;
  for (const t of db.prepare(`SELECT substr(t.created_at, 1, 13) || ':00:00' || substr(t.created_at, -6) AS hour, COALESCE(p.category, ti.category, 'Uncategorized') AS category, SUM(ti.line_total) AS revenue FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id
      LEFT JOIN products p ON p.id = ti.product_id WHERE t.created_at >= ? AND t.created_at < ? AND t.payment_status = 'completed' GROUP BY 1, 2`).iterate(a, b) as Iterable<{ hour: string; category: string; revenue: number }>) get(day(t.hour)).by_category.push({ category: t.category, revenue: t.revenue });
  const others = (db.prepare('SELECT business_date AS date, net, by_category FROM other_register_sales WHERE business_date >= ? AND business_date < ?').all(from, to) as { date: string; net: number; by_category: string }[]).map((o) => ({ ...o, by_category: JSON.parse(o.by_category) }));
  return {
    timezone: zone, lines, sales: [...sales.values(), ...others], open_counts: (db.prepare("SELECT COUNT(*) AS n FROM count_sessions WHERE status IN ('generated', 'counting', 'review')").get() as { n: number }).n,
    flagged: db.prepare("SELECT DISTINCT i.barcode, COALESCE(p.name, i.item_name) AS name FROM count_session_items i JOIN count_sessions s ON s.uid = i.session_uid AND s.status <> 'cancelled' LEFT JOIN products p ON p.barcode = i.barcode WHERE i.placeholder = 1 AND COALESCE(p.price, 0) = 0 ORDER BY 2").all() as { barcode: string; name: string }[],
    ...countSettings(db),
  };
}
