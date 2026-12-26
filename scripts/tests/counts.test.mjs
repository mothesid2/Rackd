// Count sheets, comparison and shrink sums.   node --test scripts/tests/counts.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), C = require('../../dist/shared/counts.js'), S = require('../../dist/shared/sheet.js');
const input = (vendors) => ({ category: 'Snacks', vendors, count_id: 'AB12CD34', generated_at: 'Dec 25, 2026 9:00 AM', generated_by: 'Marcus Reed', link: C.COUNT_LINK + 'de300000-0000-4000-8000-000000000001' });
const texts = (page) => page.filter((m) => m.t === 'text').map((m) => m.text);
const many = (n, p) => Array.from({ length: n }, (_, i) => ({ name: `${p} item ${String(i + 1).padStart(3, '0')}` }));

test('sheet: only names and blank boxes, even when the caller passes more', () => {
  const all = S.layoutSheet(input([{ name: 'Prairie', items: [{ name: 'Trail Mix', on_hand: 731, unit_cost: 9.87, price: 4321, pack: 'Case of 12' }] }])).flatMap(texts).join('|');
  for (const secret of ['731', '9.87', '4321', '$']) assert.ok(!all.includes(secret), secret);
  assert.match(all, /VENDOR: Prairie\|Count\|Recount\|Trail Mix \(Case of 12\)/);
});
test('sheet: vendor header on every page, one sign-off after all tables, page x of y', () => {
  const pages = S.layoutSheet(input([{ name: 'Alpha', items: many(70, 'A') }, { name: 'Beta', items: many(20, 'B') }, { name: null, items: many(3, 'C') }]));
  assert.ok(pages.length >= 4);
  pages.forEach((p, i) => { const t = texts(p); assert.ok(t.includes(`Page ${i + 1} of ${pages.length}`)); assert.equal(t[t.length - 4], 'Snacks'); if (t.some((s) => /item \d+/.test(s))) assert.ok(t.some((s) => s.startsWith('VENDOR: ')), `page ${i + 1}`); });
  const t = pages.flatMap(texts), at = (s) => t.indexOf(s);
  for (const who of ['Counted by', 'Recounted by', 'Manager sign-off']) assert.equal(t.filter((s) => s === who).length, 1);
  assert.ok(at('Counted by') > at('CATEGORY TOTAL: Snacks') && at('CATEGORY TOTAL: Snacks') > at('Total, Unassigned'));
  assert.ok(t.includes('VENDOR: Unassigned'));
  for (const p of pages) for (const m of p) { const x = m.t === 'line' ? Math.max(m.x1, m.x2) : m.x + (m.w ?? 0), y = m.t === 'line' ? Math.max(m.y1, m.y2) : m.y + (m.h ?? 0); assert.ok(x <= 588 && y <= 768 && (m.x ?? m.x1) >= 25, JSON.stringify(m)); }
});
test('sheet: long names wrap, odd characters do not break the file', () => {
  const pages = S.layoutSheet(input([{ name: 'V'.repeat(200), items: [{ name: 'Crème brûlée (large) 日本 '.repeat(12) }] }])), pdf = Buffer.from(S.sheetPdf(pages)).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.endsWith('%%EOF') && /Cr\xe8me br\xfbl\xe9e \\\(large\\\) \?\?/.test(pdf));
  const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]); assert.equal(pdf.slice(xref, xref + 4), 'xref');
  assert.equal((S.sheetHtml(pages, 'x').match(/<svg/g) ?? []).length, pages.length);
});
test('which items, and their order', () => {
  const i = (name, vendor, on_hand, last = null) => ({ name, vendor, on_hand, last_counted_at: last }), now = Date.parse('2026-12-25T00:00:00Z');
  const list = [i('b', 'zeta', 1), i('Loose', null, 4), i('A', 'Zeta', 0), i('x', 'alpha', 2, '2026-12-20T00:00:00Z'), i('y', ' ', 1, '2026-01-01T00:00:00Z')], names = (o, r) => C.chooseItems(list, o, now, r).map((x) => x.name);
  assert.deepEqual(names({ which: 'all' }), ['x', 'A', 'b', 'Loose', 'y']); assert.deepEqual(names({ which: 'in_stock' }), ['x', 'b', 'Loose', 'y']);
  assert.deepEqual(names({ which: 'not_counted', days: 30 }), ['A', 'b', 'Loose', 'y']); assert.equal(names({ which: 'random', sample: 2 }).length, 2);
  assert.deepEqual(C.byVendor(C.chooseItems(list, { which: 'all' }, now)).map((v) => [v.name, v.items.length]), [['alpha', 1], ['Zeta', 2], [null, 2]]);
});
test('comparison: recount wins, sales during the count are not missing stock, one unit is a difference', () => {
  assert.deepEqual(C.compareCount(30, -4, 26, null), { expected: 26, counted: 26, difference: 0 }); assert.equal(C.compareCount(30, 0, 29, null).difference, -1);
  assert.equal(C.compareCount(30, 0, 25, 30).difference, 0); assert.equal(C.compareCount(30, 0, 25, 0).difference, -30); assert.equal(C.compareCount(30, 0, null, null), null);
  assert.equal(C.countFromCode(C.COUNT_LINK + 'DE300000-0000-4000-8000-000000000001'), 'de300000-0000-4000-8000-000000000001'); assert.equal(C.countFromCode('850001000011'), null);
});
test('shrink: totals are the sum of the adjustments, in the store time zone, with percent of sales', () => {
  const l = (at, delta, category, reason_code = 'count_correction', name = category) => ({ at, delta, unit_cost: 2, unit_price: 5, name, category, vendor: null, reason_code, from_count: true });
  const lines = [l('2026-12-02T18:00:00Z', -10, 'Snacks'), l('2026-12-03T18:00:00Z', 3, 'Snacks'), l('2026-12-04T02:00:00Z', -5, 'Drinks', 'damaged'), l('2026-12-01T04:00:00Z', -99, 'Snacks')], sales = [{ date: '2026-12-02', net: 700, by_category: [{ category: 'snacks', revenue: 140 }] }];
  const s = C.summarizeShrink(lines, sales, '2026-12-01', '2026-12-26', 'America/Chicago');          // the last line is still November there
  assert.deepEqual([s.units, s.cost, s.retail, s.short_units, s.over_units, s.percent], [12, 24, 60, 15, 3, 3.43]);
  for (const k of ['category', 'vendor', 'reason', 'weekday', 'shift']) assert.equal(s[k].reduce((a, g) => a + g.cost, 0), s.cost, k);
  assert.deepEqual(s.category[0], { key: 'Snacks', units: 7, cost: 14, percent: 10 }); assert.equal(s.weekday.find((g) => g.key === 'Thursday').units, 2);
  assert.deepEqual(C.shrinkRange('week', '2026-12-25'), { from: '2026-12-21', to: '2026-12-26', before: '2026-12-14' }); assert.equal(C.shrinkRange('month', '2026-01-05').before, '2025-12-01');
  assert.match(C.shrinkCsv(s, 'a', 'b'), /Net shrink,12,24,3.43/); assert.match(C.shrinkCsv(C.summarizeShrink([l('2026-12-02T18:00:00Z', -1, '=1+1')], [], '2026-12-01', '2026-12-03', 'UTC'), 'a', 'b'), /"'=1\+1"/);
});
test('trend compares the same number of days; limits; packs and loose', () => {
  assert.deepEqual(C.shrinkBefore(C.shrinkRange('month', '2026-12-25')), { from: '2026-11-01', to: '2026-11-26' }); assert.deepEqual(C.shrinkBefore({ from: '2026-03-01', to: '2026-04-01', before: '2026-02-01' }), { from: '2026-02-01', to: '2026-03-01' });
  const s = { category: [{ key: 'Snacks', units: 1, cost: 5, percent: 2.5 }, { key: 'Drinks', units: 1, cost: 5, percent: null }] }; assert.deepEqual(C.overLimit(s, { snacks: 2, drinks: 1 }).map((g) => [g.key, g.limit]), [['Snacks', 2]]); assert.equal(C.overLimit(s, { snacks: 2.5 }).length, 0);
  assert.deepEqual(C.packAndLoose(29, 12), { packs: 2, loose: 5 }); assert.deepEqual(C.packAndLoose(null, 12), { packs: null, loose: null });
});
