import test from 'node:test';
import assert from 'node:assert/strict';
import * as pay from '../../src/shared/pay.ts';
import { resolvePermission } from '../../src/shared/permissions.ts';
import { combineSales, addTotals } from '../../src/shared/sales.ts';

const tz = 'America/Chicago', H = 3600000;
const rules = (o) => ({ tz, overtime: 'none', type: 'weekly', anchor: '2026-01-05', ...o });
const at = (d, t) => new Date(pay.zonedToUtc(d, t, tz)).toISOString();
const shift = (d, a, b, breaks) => ({ clock_in: at(d, a), clock_out: at(b < a ? pay.addDays(d, 1) : d, b), breaks });

test('pay periods', () => {
  assert.deepEqual(pay.payPeriod('2026-01-11', 'weekly', '2026-01-05'), { start: '2026-01-05', end: '2026-01-12' });
  assert.deepEqual(pay.payPeriod('2026-01-12', 'weekly', '2026-01-05'), { start: '2026-01-12', end: '2026-01-19' });
  assert.deepEqual(pay.payPeriod('2026-01-04', 'biweekly', '2026-01-05'), { start: '2025-12-22', end: '2026-01-05' });
  assert.deepEqual(pay.payPeriod('2028-02-29', 'semimonthly', '2026-01-05'), { start: '2028-02-16', end: '2028-03-01' });
  assert.deepEqual(pay.payPeriod('2026-02-15', 'semimonthly', '2026-01-05'), { start: '2026-02-01', end: '2026-02-16' });
  assert.deepEqual(pay.payPeriod('2026-01-03', 'monthly', '2026-01-31'), { start: '2025-12-28', end: '2026-01-28' });
  const p = pay.payPeriod('2026-12-31', 'semimonthly', '2026-01-05');
  assert.deepEqual(pay.shiftPeriod(p, 1, 'semimonthly', '2026-01-05'), { start: '2027-01-01', end: '2027-01-16' });
  assert.deepEqual(pay.shiftPeriod(p, -1, 'semimonthly', '2026-01-05'), { start: '2026-12-01', end: '2026-12-16' });
});
test('time zones and clock changes', () => {
  assert.equal(at('2026-07-01', '09:00'), '2026-07-01T14:00:00.000Z');
  assert.equal(at('2026-01-01', '09:00'), '2026-01-01T15:00:00.000Z');
  // spring forward 2026-03-08, fall back 2026-11-01: midnight to 8 AM is 7 and 9 real hours
  assert.equal(pay.workedByDay(shift('2026-03-08', '00:00', '08:00'), tz)[0].ms, 7 * H);
  assert.equal(pay.workedByDay(shift('2026-11-01', '00:00', '08:00'), tz)[0].ms, 9 * H);
  assert.equal(new Date(pay.zonedToUtc('2026-11-01', '01:30', tz)).toISOString(), '2026-11-01T06:30:00.000Z');
  assert.equal(pay.localTime(pay.zonedToUtc('2026-03-08', '02:30', tz), tz), '03:30');
});
test('a night shift is split at local midnight and breaks come out of the right day', () => {
  const e = shift('2026-05-01', '22:00', '06:00', [{ start: at('2026-05-01', '23:30'), end: at('2026-05-02', '00:30') }]);
  assert.deepEqual(pay.workedByDay(e, tz), [{ date: '2026-05-01', ms: 1.5 * H }, { date: '2026-05-02', ms: 5.5 * H }]);
});
test('an open entry counts to now, an open break stops the count', () => {
  const now = Date.parse(at('2026-05-01', '12:00'));
  assert.equal(pay.workedByDay({ clock_in: at('2026-05-01', '09:00'), clock_out: null }, tz, now)[0].ms, 3 * H);
  assert.equal(pay.workedByDay({ clock_in: at('2026-05-01', '09:00'), clock_out: null, breaks: [{ start: at('2026-05-01', '11:00'), end: null }] }, tz, now)[0].ms, 2 * H);
});
test('overtime under each rule', () => {
  const week = [0, 1, 2, 3, 4].map((i) => shift(pay.addDays('2026-01-05', i), '08:00', '17:00'));   // 5 x 9 h
  const p = { start: '2026-01-05', end: '2026-01-12' }, rateCents = 1000;
  assert.equal(pay.summarize(week, p, rules({ rateCents })).grossCents, 45000);
  const w = pay.summarize(week, p, rules({ rateCents, overtime: 'weekly_over_40' }));
  assert.equal(w.overtimeMs, 5 * H); assert.equal(w.grossCents, 40 * 1000 + 5 * 1500); assert.equal(w.days[4].overtimeMs, 5 * H);
  const d = pay.summarize(week, p, rules({ rateCents, overtime: 'daily_over_8' }));
  assert.equal(d.overtimeMs, 5 * H); assert.equal(d.days[0].overtimeMs, H);
});
test('weekly overtime uses the whole week even when the pay period starts inside it', () => {
  // semimonthly from Thursday 2026-01-01... the week Mon 12 to Sun 18 holds the change on the 16th
  const week = [12, 13, 14, 15, 16].map((d) => shift(`2026-01-${d}`, '08:00', '18:00'));   // 5 x 10 h, the last day is all overtime
  const r = rules({ type: 'semimonthly', overtime: 'weekly_over_40', rateCents: 1000 }), p = pay.payPeriod('2026-01-16', 'semimonthly', r.anchor);
  assert.equal(pay.fetchRange(p, tz, r.type, r.anchor).from, at('2026-01-12', '00:00'));
  const s = pay.summarize(week, p, r);
  assert.equal(s.ms, 10 * H); assert.equal(s.overtimeMs, 10 * H); assert.equal(s.grossCents, 15000);
});
test('deductions, no rate, csv', () => {
  const p = { start: '2026-01-05', end: '2026-01-12' }, e = [shift('2026-01-05', '08:00', '16:20')];
  const s = pay.summarize(e, p, rules({ rateCents: 1500, deductions: [{ name: 'Uniform', kind: 'flat', amount: 5 }, { name: 'Set aside', kind: 'percent', amount: 10 }] }));
  assert.equal(s.grossCents, 12500); assert.equal(s.netCents, 12500 - 500 - 1250);
  assert.equal(pay.summarize([], p, rules({ rateCents: 1500, deductions: [{ name: 'Uniform', kind: 'flat', amount: 5 }] })).netCents, 0);
  assert.equal(pay.summarize(e, p, rules({})).grossCents, null);
  const out = pay.hoursCsv([{ name: '=Kit, "K"', entries: e, rules: rules({}) }], p);
  assert.ok(!/rate|gross/i.test(out)); assert.ok(out.includes(`"'=Kit, ""K""",2026-01-05,8.33,8.33,0.00`));
  assert.ok(pay.hoursCsv([{ name: 'Kit', entries: e, rules: rules({ rateCents: 1500 }) }], p).includes('15.00,125.00'));
  assert.equal(pay.formatHours(8.3333 * H), '8h 20m');
});
test('permission resolution', () => {
  assert.equal(resolvePermission('view_pay_rates', 'manager', null, null), false);
  assert.equal(resolvePermission('view_pay_rates', 'manager', true, false), true);
  assert.equal(resolvePermission('view_pay_rates', 'employee', true, true), false);
  assert.equal(resolvePermission('clock_others', 'manager', null, false), false);
  assert.equal(resolvePermission('clock_others', 'employee', true, null), true);
  assert.equal(resolvePermission('view_tax_documents', 'owner', false, false), true);
  assert.equal(resolvePermission('nonsense', 'manager', true, true), false);
});
test('registers of a store add up and a Z report that no longer matches is flagged', () => {
  const t = (total, count) => addTotals([{ gross: total, discounts: 0, net: total, tax: 0, total, cash: total, card: 0, split: 0, online: 0, count }]);
  const row = (register_id, total, z) => ({ location_id: 'l', register_id, date: '2026-01-05', synced_at: '2026-01-05T2' + register_id + ':00:00Z', payload: { totals: t(total, 2), refunds: { count: 1, amount: 3 }, voids: { count: 0, amount: 0 },
    cash_drops: { count: 0, amount: 0 }, no_sales: 1, by_category: [{ category: 'Snacks', qty: 1, revenue: total }], by_hour: [{ hour: 9, count: 2, revenue: total }], z, events: [], generated_at: '' } });
  const c = combineSales([row('1', 10.1, [{ covers: 'register', printed: t(10.1, 2), on_file: t(9, 1) }]), row('2', 20.2, [{ covers: 'store', printed: t(30.3, 4), on_file: t(20.2, 2) }])]);
  assert.equal(c.totals.total, 30.3); assert.equal(c.avg_ticket, 7.58); assert.equal(c.by_category[0].revenue, 30.3); assert.equal(c.no_sales, 2);
  assert.ok(c.z[0].differences.some((d) => d.key === 'total' && d.printed === 10.1 && d.on_file === 9));
  assert.equal(c.z[1].comparable, false); assert.equal(c.synced_at, '2026-01-05T21:00:00Z');
});
