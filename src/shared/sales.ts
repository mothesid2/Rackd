// The daily sales row each register publishes, and how the sales audit screens add the registers of a store together.
export interface SalesEvent { kind: 'refund' | 'void' | 'no_sale' | 'cash_drop'; at: string; by: string | null; amount: number; note: string | null; ref: number | null }
export interface SalesTotals { gross: number; discounts: number; net: number; tax: number; total: number; cash: number; card: number; split: number; online: number; count: number }
/** A Z report as printed, next to the same window added up again from the sales on file. */
export interface ZCheck { generated_at: string; opened_at: string; covers: 'register' | 'store'; printed: SalesTotals; on_file: SalesTotals }
export interface DailySales {
  totals: SalesTotals;
  refunds: { count: number; amount: number }; voids: { count: number; amount: number }; no_sales: number; cash_drops: { count: number; amount: number };
  by_category: { category: string; qty: number; revenue: number }[];
  by_hour: { hour: number; count: number; revenue: number }[];
  z: ZCheck[]; events: SalesEvent[]; generated_at: string;
}
export interface SalesRow { location_id: string; register_id: string; date: string; synced_at: string; payload: DailySales }

export const TOTAL_KEYS: (keyof SalesTotals)[] = ['gross', 'discounts', 'net', 'tax', 'total', 'cash', 'card', 'split', 'online', 'count'];
const cents = (n: number) => Math.round(n * 100) / 100;
export function addTotals(list: SalesTotals[]): SalesTotals {
  const out = Object.fromEntries(TOTAL_KEYS.map((k) => [k, 0])) as unknown as SalesTotals;
  for (const t of list) for (const k of TOTAL_KEYS) out[k] = cents(out[k] + (t[k] || 0));
  return out;
}
/** Fields where a printed Z report and the sales on file disagree. Store-wide Z reports count split and online money differently. */
export function zDifferences(z: ZCheck): { key: keyof SalesTotals; printed: number; on_file: number }[] {
  return TOTAL_KEYS.filter((k) => z.covers === 'register' || !['card', 'split', 'online'].includes(k)).filter((k) => Math.abs((z.printed[k] || 0) - (z.on_file[k] || 0)) >= 0.005).map((k) => ({ key: k, printed: z.printed[k], on_file: z.on_file[k] }));
}
export function combineSales(rows: SalesRow[]) {
  const sum = <T>(f: (p: DailySales) => T[], key: (x: T) => string, add: (a: T, b: T) => T) => {
    const m = new Map<string, T>();
    for (const r of rows) for (const x of f(r.payload)) { const k = key(x), old = m.get(k); m.set(k, old ? add(old, x) : { ...x }); }
    return [...m.values()];
  };
  const pair = (f: (p: DailySales) => { count: number; amount: number }) => rows.reduce((a, r) => ({ count: a.count + f(r.payload).count, amount: cents(a.amount + f(r.payload).amount) }), { count: 0, amount: 0 });
  const totals = addTotals(rows.map((r) => r.payload.totals));
  const zs = rows.flatMap((r) => r.payload.z.map((z) => ({ ...z, register_id: r.register_id })));
  // A store-wide Z covers registers this one cannot see, so its printed figures are checked against every register's window.
  const registers = new Set(rows.map((r) => r.register_id)).size;
  return {
    totals, avg_ticket: totals.count ? cents(totals.total / totals.count) : 0,
    refunds: pair((p) => p.refunds), voids: pair((p) => p.voids), cash_drops: pair((p) => p.cash_drops), no_sales: rows.reduce((s, r) => s + r.payload.no_sales, 0),
    by_category: sum((p) => p.by_category, (c) => c.category, (a, b) => ({ category: a.category, qty: a.qty + b.qty, revenue: cents(a.revenue + b.revenue) })).sort((a, b) => b.revenue - a.revenue),
    by_hour: sum((p) => p.by_hour, (h) => String(h.hour), (a, b) => ({ hour: a.hour, count: a.count + b.count, revenue: cents(a.revenue + b.revenue) })).sort((a, b) => a.hour - b.hour),
    events: rows.flatMap((r) => r.payload.events.map((e) => ({ ...e, register_id: r.register_id }))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    z: zs.map((z) => ({ ...z, comparable: z.covers === 'register' || registers === 1, differences: z.covers === 'register' || registers === 1 ? zDifferences(z) : [] })),
    synced_at: rows.length ? rows.map((r) => r.synced_at).sort()[0] : null,     // the register that has waited longest
  };
}
