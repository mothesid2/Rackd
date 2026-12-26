// Hours and estimated gross pay. Pure functions shared by the register, both portals and the staff app.
// Times come in as instants (ISO text); days are calendar days in the business time zone, so a shift across midnight or
// across a clock change lands on the right days with its real length. Tax and withholding are never calculated.

export type OvertimeRule = 'none' | 'weekly_over_40' | 'daily_over_8';
export type PayPeriodType = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';
export interface TimeBreak { start: string; end: string | null }
export interface TimeEntry { clock_in: string; clock_out: string | null; breaks?: TimeBreak[] }
export interface Deduction { name: string; kind: 'flat' | 'percent'; amount: number }
/** Calendar dates, YYYY-MM-DD; end is the day after the last day. */
export interface Period { start: string; end: string }

export const PAY_DISCLAIMER = 'These figures are estimates for your information. They are not payroll, a pay stub, or tax advice. Rackd is not a payroll provider or a tax adviser.';
const DAY = 86_400_000, HOUR = 3_600_000;

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
}
export function dayOfWeek(date: string): number { return new Date(date + 'T00:00:00Z').getUTCDay(); }
function daysBetween(a: string, b: string): number { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY); }

const formats = new Map<string, Intl.DateTimeFormat>();
function wallClock(ms: number, tz: string): { date: string; time: string; asUtc: number } {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formats.set(tz, f);
  }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(ms)) p[x.type] = x.value;
  const date = `${p.year}-${p.month}-${p.day}`, time = `${p.hour}:${p.minute}`;
  return { date, time, asUtc: Date.parse(`${date}T${time}:${p.second}Z`) };
}
export function localDate(at: string | number, tz: string): string { return wallClock(new Date(at).getTime(), tz).date; }
/** HH:MM on a 24 hour clock, for input fields. */
export function localTime(at: string | number, tz: string): string { return wallClock(new Date(at).getTime(), tz).time; }
/** The instant of a wall clock time. A time skipped by the spring change moves forward; a repeated one means the first. */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const want = Date.parse(`${date}T${time.length === 5 ? time + ':00' : time}Z`);
  const offsets = [want - DAY, want + DAY].map((ms) => wallClock(ms, tz).asUtc - Math.floor(ms / 1000) * 1000);
  const hits = offsets.map((o) => want - o).filter((ms) => wallClock(ms, tz).asUtc === want);
  return hits.length ? Math.min(...hits) : want - offsets[0];
}

/** The pay period that holds a date. Semimonthly is the 1st to 15th and the 16th to month end; monthly starts on the anchor's day (28 at most). */
export function payPeriod(date: string, type: PayPeriodType, anchor: string): Period {
  if (type === 'weekly' || type === 'biweekly') {
    const len = type === 'weekly' ? 7 : 14;
    const start = addDays(anchor, Math.floor(daysBetween(anchor, date) / len) * len);
    return { start, end: addDays(start, len) };
  }
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)) - 1, d = Number(date.slice(8, 10));
  const iso = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
  if (type === 'semimonthly') return d <= 15 ? { start: iso(y, m, 1), end: iso(y, m, 16) } : { start: iso(y, m, 16), end: iso(y, m + 1, 1) };
  const from = Math.min(28, Number(anchor.slice(8, 10)));
  const mm = d >= from ? m : m - 1;
  return { start: iso(y, mm, from), end: iso(y, mm + 1, from) };
}
export function shiftPeriod(p: Period, by: -1 | 1, type: PayPeriodType, anchor: string): Period {
  return payPeriod(by < 0 ? addDays(p.start, -1) : p.end, type, anchor);
}
export function monthPeriod(date: string): Period { return payPeriod(date, 'monthly', '2000-01-01'); }

/** The work week starts on the weekday the pay period starts on, or on Monday when pay periods are not whole weeks. */
export function workWeekStart(date: string, type: PayPeriodType, anchor: string): string {
  const first = type === 'weekly' || type === 'biweekly' ? dayOfWeek(anchor) : 1;
  return addDays(date, -((dayOfWeek(date) - first + 7) % 7));
}
/** Entries needed to work a period out: weekly overtime looks back to the start of the period's first week. */
export function fetchRange(p: Period, tz: string, type: PayPeriodType, anchor: string): { from: string; to: string } {
  return { from: new Date(zonedToUtc(workWeekStart(p.start, type, anchor), '00:00', tz)).toISOString(), to: new Date(zonedToUtc(p.end, '00:00', tz)).toISOString() };
}

/** Worked time per local day, breaks taken out. An open entry counts up to now. */
export function workedByDay(e: TimeEntry, tz: string, now: number = Date.now()): { date: string; ms: number }[] {
  const from = Date.parse(e.clock_in), to = e.clock_out ? Date.parse(e.clock_out) : Math.max(now, from);
  let parts: [number, number][] = [[from, to]];
  for (const b of e.breaks ?? []) {
    const s = Date.parse(b.start), t = b.end ? Date.parse(b.end) : to;
    parts = parts.flatMap(([a, z]) => [[a, Math.min(z, s)], [Math.max(a, t), z]] as [number, number][]).filter(([a, z]) => z > a);
  }
  const out = new Map<string, number>();
  for (const [a, z] of parts) {
    let at = a;
    while (at < z) {
      const date = localDate(at, tz), next = Math.min(z, zonedToUtc(addDays(date, 1), '00:00', tz));
      out.set(date, (out.get(date) ?? 0) + next - at);
      at = next;
    }
  }
  return [...out].map(([date, ms]) => ({ date, ms }));
}

export interface PayDay { date: string; ms: number; overtimeMs: number }
export interface PaySummary { days: PayDay[]; ms: number; regularMs: number; overtimeMs: number; grossCents: number | null; deductions: { name: string; cents: number }[]; netCents: number | null }
export interface PayRules { tz: string; overtime: OvertimeRule; type: PayPeriodType; anchor: string; rateCents?: number | null; deductions?: Deduction[] }

export function summarize(entries: TimeEntry[], period: Period, rules: PayRules, now: number = Date.now()): PaySummary {
  const byDate = new Map<string, number>();
  for (const e of entries) for (const d of workedByDay(e, rules.tz, now)) byDate.set(d.date, (byDate.get(d.date) ?? 0) + d.ms);
  const days: PayDay[] = [];
  let week = '', inWeek = 0;
  for (const date of [...byDate.keys()].sort()) {
    const ms = byDate.get(date) as number, w = workWeekStart(date, rules.type, rules.anchor);
    if (w !== week) { week = w; inWeek = 0; }
    inWeek += ms;
    const over = rules.overtime === 'daily_over_8' ? ms - 8 * HOUR : rules.overtime === 'weekly_over_40' ? Math.min(ms, inWeek - 40 * HOUR) : 0;
    if (date >= period.start && date < period.end) days.push({ date, ms, overtimeMs: Math.max(0, over) });
  }
  const ms = days.reduce((s, d) => s + d.ms, 0), overtimeMs = days.reduce((s, d) => s + d.overtimeMs, 0), regularMs = ms - overtimeMs;
  if (rules.rateCents == null) return { days, ms, regularMs, overtimeMs, grossCents: null, deductions: [], netCents: null };
  const grossCents = Math.round(((regularMs + overtimeMs * 1.5) / HOUR) * rules.rateCents);
  const deductions = (grossCents > 0 ? rules.deductions ?? [] : []).map((d) => ({ name: d.name, cents: Math.round(d.kind === 'percent' ? (grossCents * d.amount) / 100 : d.amount * 100) }));
  return { days, ms, regularMs, overtimeMs, grossCents, deductions, netCents: Math.max(0, grossCents - deductions.reduce((s, d) => s + d.cents, 0)) };
}

export function formatHours(ms: number): string {
  const min = Math.round(ms / 60_000);
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}
export function decimalHours(ms: number): string { return (ms / HOUR).toFixed(2); }

export function csv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = v == null ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s;      // a name must not run as a spreadsheet formula
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
export interface PayrollPerson { name: string; entries: TimeEntry[]; rules: PayRules }
/** One row per person and day, then a total row per person. Rates and pay appear only when the caller was given them. */
export function hoursCsv(people: PayrollPerson[], period: Period, now: number = Date.now()): string {
  const pay = people.some((p) => p.rules.rateCents != null);
  const rows: (string | number | null)[][] = [['Employee', 'Date', 'Hours', 'Regular hours', 'Overtime hours', ...(pay ? ['Hourly rate', 'Estimated gross pay'] : []), 'Open entry']];
  for (const p of people) {
    const s = summarize(p.entries, period, p.rules, now), open = p.entries.some((e) => !e.clock_out) ? 'yes' : '';
    for (const d of s.days) rows.push([p.name, d.date, decimalHours(d.ms), decimalHours(d.ms - d.overtimeMs), decimalHours(d.overtimeMs), ...(pay ? [null, null] : []), null]);
    rows.push([p.name, `Total ${period.start} to ${addDays(period.end, -1)}`, decimalHours(s.ms), decimalHours(s.regularMs), decimalHours(s.overtimeMs),
      ...(pay ? [p.rules.rateCents == null ? null : (p.rules.rateCents / 100).toFixed(2), s.grossCents == null ? null : (s.grossCents / 100).toFixed(2)] : []), open]);
  }
  return csv(rows);
}
