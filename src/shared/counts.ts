// Inventory counts and shrink. The register and every screen use these; the cloud functions (migration 106) return the same shapes.
export type CountStatus = 'generated' | 'counting' | 'review' | 'completed' | 'cancelled';
export interface CountOptions { which: 'all' | 'in_stock' | 'not_counted' | 'random'; days?: number; sample?: number }
export const COUNT_LINK = 'https://staff.r4ckd.net/counts/';
/** The count in a scanned code or typed link. Null when it is something else, such as an item's barcode. */
export function countFromCode(code: string): string | null {
  return /\/counts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i.exec(code)?.[1].toLowerCase() ?? null;
}
export const shortId = (uid: string) => uid.slice(0, 8).toUpperCase();

export const COUNT_REASONS: [string, string][] = [
  ['count_correction', 'Count correction'], ['miscount', 'Miscount corrected'], ['shrink_unexplained', 'Shrink, unexplained'], ['damaged_expired', 'Damaged or expired'],
  ['suspected_theft', 'Suspected theft'], ['vendor_short', 'Vendor short shipment'], ['data_entry', 'Data entry error'], ['transfer_not_recorded', 'Transfer not recorded'],
];
/** Reasons on a manual stock change that count as shrink. A change without one of these is not in the shrink counter. */
export const STOCK_REASONS: [string, string][] = [['damaged', 'Damaged'], ['expired', 'Expired'], ['theft', 'Theft'], ['write_off', 'Write-off'], ['vendor_shortage', 'Vendor shortage']];
export const reasonLabel = (code: string | null | undefined): string => [...COUNT_REASONS, ...STOCK_REASONS].find((r) => r[0] === code)?.[1] ?? (code || 'Count correction');

export interface Countable { name: string; vendor: string | null; on_hand: number; last_counted_at: string | null }
const fold = (s: string) => s.trim().toLowerCase();
/** What goes on a sheet, in printed order: vendor, then name, items without a vendor last. */
export function chooseItems<T extends Countable>(items: T[], o: CountOptions, now = Date.now(), random: () => number = Math.random): T[] {
  let list = [...items];
  if (o.which === 'in_stock') list = list.filter((i) => i.on_hand > 0);
  if (o.which === 'not_counted') { const since = now - Math.max(1, o.days ?? 30) * 86_400_000; list = list.filter((i) => !i.last_counted_at || Date.parse(i.last_counted_at) < since); }
  if (o.which === 'random') {
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    list = list.slice(0, Math.max(1, o.sample ?? 20));
  }
  const by = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return list.sort((a, b) => Number(!a.vendor?.trim()) - Number(!b.vendor?.trim()) || by(fold(a.vendor ?? ''), fold(b.vendor ?? '')) || by(fold(a.name), fold(b.name)));
}
/** Neighbours with the same vendor become one table. */
export function byVendor<T extends { vendor: string | null }>(items: T[]): { name: string | null; items: T[] }[] {
  const out: { name: string | null; items: T[] }[] = [];
  for (const i of items) { const name = i.vendor?.trim() || null, last = out[out.length - 1]; if (last && fold(last.name ?? '') === fold(name ?? '')) last.items.push(i); else out.push({ name, items: [i] }); }
  return out;
}

export interface CountSession { uid: string; location_id: string | null; category: string; status: CountStatus; generated_by_name: string | null; generated_at: string; approved_by_name: string | null; approved_at: string | null; total?: number; counted?: number }
/** What a counting screen gets. There is no expected quantity here. */
export interface CountItem { uid: string; name: string; vendor: string | null; barcode: string | null; pack_name: string | null; pack_units: number | null; sort_index: number; write_in: boolean; placeholder: boolean; count: number | null; recount: number | null; codes?: string[] }
export interface CountResult extends CountItem { category: string; expected: number; counted: number; difference: number; unit_cost: number; unit_price: number; answer: 'yes' | 'no' | null; reason_code: string | null; note: string | null; superseded: boolean }
const cents = (n: number) => Math.round(n * 100) / 100 + 0;

/** A recount replaces the count. Expected is the snapshot plus every stock change up to the moment this item was counted. */
export function compareCount(snapshot: number, movedBeforeCount: number, count: number | null, recount: number | null): { expected: number; counted: number; difference: number } | null {
  const counted = recount ?? count;
  if (counted == null) return null;
  const expected = snapshot + movedBeforeCount;
  return { expected, counted, difference: counted - expected };
}
export const needsAnswer = (r: Pick<CountResult, 'difference' | 'answer' | 'superseded'>) => r.difference !== 0 && !r.answer && !r.superseded;
/** Largest dollar difference at cost first. */
export const byImpact = <T extends { difference: number; unit_cost: number; unit_price: number; name: string }>(list: T[]): T[] =>
  [...list].sort((a, b) => Math.abs(b.difference * b.unit_cost) - Math.abs(a.difference * a.unit_cost) || Math.abs(b.difference * b.unit_price) - Math.abs(a.difference * a.unit_price) || Math.abs(b.difference) - Math.abs(a.difference) || a.name.localeCompare(b.name));
export interface CountTotals { items: number; off: number; counted: number; expected: number; net: number; short: number; over: number; net_cost: number; short_cost: number; over_cost: number; net_retail: number }
export function countTotals(list: Pick<CountResult, 'expected' | 'counted' | 'difference' | 'unit_cost' | 'unit_price'>[]): CountTotals {
  const t = { items: list.length, off: 0, counted: 0, expected: 0, net: 0, short: 0, over: 0, net_cost: 0, short_cost: 0, over_cost: 0, net_retail: 0 };
  for (const r of list) {
    t.counted += r.counted; t.expected += r.expected; t.net += r.difference; if (r.difference) t.off++;
    if (r.difference < 0) { t.short -= r.difference; t.short_cost -= r.difference * r.unit_cost; } else { t.over += r.difference; t.over_cost += r.difference * r.unit_cost; }
    t.net_cost += r.difference * r.unit_cost; t.net_retail += r.difference * r.unit_price;
  }
  for (const k of ['net_cost', 'short_cost', 'over_cost', 'net_retail'] as const) t[k] = cents(t[k]);
  return t;
}

// ---------------------------------------------------------------- shrink
/** One posted stock correction: an approved count, or a manual change with a shrink reason. delta is negative for a loss. */
export interface ShrinkLine { at: string; delta: number; unit_cost: number; unit_price: number; name: string; category: string | null; vendor: string | null; reason_code: string; from_count: boolean }
export interface ShrinkSales { date: string; net: number; by_category: { category: string; revenue: number }[] }
export interface ShrinkGroup { key: string; units: number; cost: number; percent: number | null }
export interface Shrink { units: number; cost: number; retail: number; short_units: number; short_cost: number; over_units: number; over_cost: number; sales: number; percent: number | null; category: ShrinkGroup[]; vendor: ShrinkGroup[]; reason: ShrinkGroup[]; weekday: ShrinkGroup[]; shift: ShrinkGroup[]; items: ShrinkGroup[] }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Percent of sales, null without sales. */
const share = (cost: number, sales: number) => (sales > 0 ? Math.round((cost / sales) * 10_000) / 100 : null);
/** Shrink is what was lost: shortages minus overages. from and to are dates in the store's time zone, to is not included. */
export function summarizeShrink(lines: ShrinkLine[], sales: ShrinkSales[], from: string, to: string, tz: string): Shrink {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const inRange = lines.flatMap((l) => { const p = Object.fromEntries(f.formatToParts(new Date(l.at)).map((x) => [x.type, x.value])), date = `${p.year}-${p.month}-${p.day}`; return date >= from && date < to ? [{ ...l, date, hour: Number(p.hour) }] : []; });
  const sold = sales.filter((s) => s.date >= from && s.date < to), total = sold.reduce((a, s) => a + s.net, 0), bySale = new Map<string, number>();
  for (const s of sold) for (const c of s.by_category) bySale.set(fold(c.category), (bySale.get(fold(c.category)) ?? 0) + c.revenue);
  const group = (key: (l: (typeof inRange)[number]) => string, base: (k: string) => number = () => total): ShrinkGroup[] => {
    const m = new Map<string, { units: number; cost: number }>();
    for (const l of inRange) { const k = key(l), g = m.get(k) ?? { units: 0, cost: 0 }; g.units -= l.delta; g.cost -= l.delta * l.unit_cost; m.set(k, g); }
    return [...m].map(([k, g]) => ({ key: k, units: g.units + 0, cost: cents(g.cost), percent: share(g.cost, base(k)) })).sort((a, b) => b.cost - a.cost || b.units - a.units || a.key.localeCompare(b.key));
  };
  const o = { units: 0, cost: 0, retail: 0, short_units: 0, short_cost: 0, over_units: 0, over_cost: 0 };
  for (const l of inRange) {
    o.units -= l.delta; o.cost -= l.delta * l.unit_cost; o.retail -= l.delta * l.unit_price;
    if (l.delta < 0) { o.short_units -= l.delta; o.short_cost -= l.delta * l.unit_cost; } else { o.over_units += l.delta; o.over_cost += l.delta * l.unit_cost; }
  }
  const cost = cents(o.cost);
  return {
    units: o.units + 0, cost, retail: cents(o.retail), short_units: o.short_units, short_cost: cents(o.short_cost), over_units: o.over_units, over_cost: cents(o.over_cost), sales: cents(total), percent: share(o.cost, total),
    category: group((l) => l.category?.trim() || 'Uncategorized', (k) => bySale.get(fold(k)) ?? 0), vendor: group((l) => l.vendor?.trim() || 'Unassigned'), reason: group((l) => reasonLabel(l.reason_code)),
    weekday: group((l) => DAYS[new Date(`${l.date}T12:00:00Z`).getUTCDay()]).sort((a, b) => DAYS.indexOf(a.key) - DAYS.indexOf(b.key)), shift: group((l) => (l.hour < 12 ? 'Morning' : l.hour < 17 ? 'Afternoon' : 'Evening')),
    items: group((l) => l.name).filter((g) => g.cost > 0 || g.units > 0).slice(0, 10),
  };
}
/** Start and end (not included) of a period, and of the one before it for the trend. */
export function shrinkRange(period: 'today' | 'week' | 'month' | 'year', today: string): { from: string; to: string; before: string } {
  const d = new Date(`${today}T00:00:00Z`), iso = (x: Date) => x.toISOString().slice(0, 10), add = (x: Date, n: number) => new Date(x.getTime() + n * 86_400_000), y = d.getUTCFullYear(), m = d.getUTCMonth(), end = iso(add(d, 1));
  if (period === 'today') return { from: today, to: end, before: iso(add(d, -1)) };
  if (period === 'week') { const s = add(d, -((d.getUTCDay() + 6) % 7)); return { from: iso(s), to: end, before: iso(add(s, -7)) }; }
  if (period === 'month') return { from: iso(new Date(Date.UTC(y, m, 1))), to: end, before: iso(new Date(Date.UTC(y, m - 1, 1))) };
  return { from: `${y}-01-01`, to: end, before: `${y - 1}-01-01` };
}
/** The same number of days at the start of the period before, so a month so far is compared with the same part of last month. */
export function shrinkBefore(r: { from: string; to: string; before: string }): { from: string; to: string } {
  const ms = Date.parse(r.to) - Date.parse(r.from), to = new Date(Date.parse(r.before) + ms).toISOString().slice(0, 10);
  return { from: r.before, to: to < r.from ? to : r.from };
}
/** Categories whose shrink is over the owner's limit (percent of that category's sales). */
export function overLimit(s: Shrink, thresholds: Record<string, number>): (ShrinkGroup & { limit: number })[] {
  const limits = new Map(Object.entries(thresholds).map(([k, v]) => [fold(k), v]));
  return s.category.flatMap((g) => { const limit = limits.get(fold(g.key)); return limit != null && g.percent != null && g.percent > limit ? [{ ...g, limit }] : []; });
}
/** Whole packs and loose units, for the two entry fields. */
export const packAndLoose = (units: number | null, per: number): { packs: number | null; loose: number | null } => (units == null ? { packs: null, loose: null } : { packs: Math.floor(units / per), loose: units % per });
const cell = (v: string | number | null) => { const s = String(v ?? ''); return /^[=+\-@\t]/.test(s) && typeof v !== 'number' ? `"'${s.replace(/"/g, '""')}"` : /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function shrinkCsv(s: Shrink, from: string, lastDay: string): string {
  const rows: (string | number | null)[][] = [['Shrink', `${from} to ${lastDay}`], [], ['', 'Units', 'Cost', 'Percent of sales'], ['Net shrink', s.units, s.cost, s.percent], ['Shortages', s.short_units, s.short_cost, null], ['Overages', s.over_units, s.over_cost, null], ['Sales', null, s.sales, null]];
  for (const [title, list] of [['Category', s.category], ['Vendor', s.vendor], ['Reason', s.reason], ['Day of week', s.weekday], ['Time of day', s.shift], ['Top items', s.items]] as [string, ShrinkGroup[]][]) { rows.push([], [title, 'Units', 'Cost', 'Percent of sales']); for (const g of list) rows.push([g.key, g.units, g.cost, g.percent]); }
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
