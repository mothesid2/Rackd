import test from 'node:test';
import assert from 'node:assert/strict';
import { Clock, distance, withQueue } from '../src/clock.ts';
import { countKey, Outbox, withAnswers, withChanges } from '../src/counts.ts';
import { Offline, Refused, Session } from '../src/session.ts';

const memory = () => { const m = new Map(); return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, del: async (k) => { m.delete(k); }, keys: async (p) => [...m.keys()].filter((k) => k.startsWith(p)).sort(), clear: async () => m.clear() }; };

test('a clock-in without a connection is kept, sent once with its own time, in order', async () => {
  let now = Date.parse('2026-03-02T14:00:00Z'), online = false; const sent = [], store = memory();
  const c = new Clock(store, async (_n, a) => { if (!online) throw new Offline(); sent.push(a); return { ok: true, flags: [] }; }, 'phone', () => now);
  assert.equal((await c.punch('in', { location: 'L' })).queued, true); now += 3600e3; assert.equal((await c.punch('break_start')).queued, true);
  await assert.rejects(c.flush()); assert.equal((await c.queue()).length, 2);
  assert.deepEqual(withQueue(null, await c.queue()).break_start, '2026-03-02T15:00:00.000Z');
  const again = new Clock(store, async (_n, a) => { sent.push(a); return { ok: true, flags: a.p_action === 'in' ? ['clock_skew'] : [] }; }, 'phone', () => now + 3600e3);     // the app was closed in between
  const [a, b] = await Promise.all([again.flush(), again.flush()]);
  assert.equal(a, b); assert.equal(a.length, 1); assert.deepEqual(sent.map((s) => [s.p_action, s.p_at]), [['in', '2026-03-02T14:00:00.000Z'], ['break_start', '2026-03-02T15:00:00.000Z']]); assert.equal(sent[0].p_device_now, '2026-03-02T16:00:00.000Z'); assert.equal((await again.queue()).length, 0);
});
test('online punches carry no device time; a refusal is not kept', async () => {
  const sent = [], c = new Clock(memory(), async (_n, a) => { sent.push(a); if (a.p_action === 'out') throw new Refused('forbidden', 403); return { ok: true }; }, 'phone');
  await c.punch('in'); assert.equal('p_at' in sent[0], false); await assert.rejects(c.punch('out'), /forbidden/); assert.equal((await c.queue()).length, 0);
});
test('server trouble keeps the queue, a refused punch leaves it and is reported', async () => {
  const store = memory(); await store.set('q:1', { event: 'e1', action: 'in', at: 'x' }); let status = 500; const c = new Clock(store, async () => { throw new Refused('no', status); }, 'p');
  await assert.rejects(c.flush()); assert.equal((await c.queue()).length, 1); status = 400; assert.deepEqual(await c.flush(), [{ ok: false, error: 'no' }]); assert.equal((await c.queue()).length, 0);
});
test('distance', () => { const d = distance({ lat: 41.8781, lng: -87.6298 }, { lat: 41.8871, lng: -87.6298 }); assert.ok(d > 990 && d < 1012); });

const json = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
function app(answers) {
  const calls = [], secure = memory(), store = memory(); let out = 0, now = 1e12, n = 0;
  const s = new Session({ url: 'https://x', anonKey: 'anon' }, secure, store, async (u, o) => { const b = JSON.parse(o.body); calls.push([u.split('/').pop(), b, o.headers.authorization]); return answers(u, b, o, ++n); }, () => now);
  s.onSignedOut = () => { out++; }; return { s, calls, secure, store, out: () => out, tick: (ms) => { now += ms; }, now: () => now };
}
const tokens = (a, w) => ({ access_token: `a${a}`, refresh_token: `r${a}`, expires_at: w.now() + 900e3 });

test('tokens stay in secure storage and memory, never in the app database', async () => {
  const w = app(() => json(200, tokens(1, w))); await w.s.signIn('sign_in', { email: 'e', password: 'p' });
  assert.equal(await w.secure.get('refresh'), 'r1'); assert.deepEqual(await w.store.keys(''), ['device']); assert.equal(w.s.confirmed, true); w.tick(10 * 60e3); assert.equal(w.s.confirmed, false);
});
test('one refresh for many calls at once', async () => {
  let r = 1; const w = app((u, b) => (b.action === 'refresh' ? json(200, tokens(++r, w)) : b.action ? json(200, tokens(1, w)) : json(200, 'null')));
  await w.s.signIn('sign_in', {}); w.tick(900e3); await Promise.all([w.s.rpc('ta_me', {}), w.s.rpc('ta_prefs', {}), w.s.rpc('ta_inbox', {})]);
  assert.equal(w.calls.filter((c) => c[1].action === 'refresh').length, 1); assert.ok(w.calls.slice(-3).every((c) => c[2] === 'Bearer a2'));
});
test('a switched-off account is signed out; no connection is not', async () => {
  let mode = 'ok'; const w = app((u, b) => { if (mode === 'down') throw new TypeError('fetch failed'); if (b.action === 'refresh') return json(401, { error: 'account_off' }); return json(200, tokens(1, w)); });
  await w.s.signIn('sign_in', {}); w.tick(900e3); mode = 'down'; await assert.rejects(w.s.rpc('ta_me', {}), Offline); assert.equal(w.out(), 0); mode = 'ok'; await assert.rejects(w.s.rpc('ta_me', {}), /account_off/); assert.equal(w.out(), 1); assert.equal(await w.secure.get('refresh'), null);
});
test('a Wi-Fi sign-in page or a gateway error counts as offline', async () => {
  let page = '<html>Sign in to Wi-Fi</html>', code = 200; const w = app((u, b) => (b.action ? json(200, tokens(1, w)) : json(code, page))); await w.s.signIn('sign_in', {});
  await assert.rejects(w.s.rpc('ta_me', {}), Offline); code = 503; await assert.rejects(w.s.rpc('ta_me', {}), Offline);
});

test('count changes wait offline, go out in order, and one that is refused does not hold up the rest', async () => {
  let online = false, refuse = ''; const sent = [], store = memory(), rpc = async (fn, a) => { if (!online) throw new Offline(); if (fn === refuse) throw new Refused('count_submitted', 400); sent.push([fn, a]); };
  const entry = (units) => ({ fn: 'ct_entry', args: { p_session: 's', p_entries: [{ uid: 'e' + units, item: 'i', type: 'count', units, at: 'x' }] } }), o = new Outbox(store, rpc, 'phone');
  assert.equal(await o.add(entry(1)), false); await o.add({ fn: 'ct_add_item', args: { p_session: 's', p_item: 'n', p_barcode: null, p_name: 'New' } }); await o.add(entry(2)); await o.add({ fn: 'ct_submit', args: { p_session: 's' } });
  const c = withChanges({ uid: 's', status: 'generated', items: [{ uid: 'i', name: 'A', sort_index: 1, count: null, recount: null }] }, await o.queue('s')); assert.equal(c.status, 'review'); assert.equal(c.items[0].count, 2); assert.deepEqual([c.items[1].name, c.items[1].write_in, c.items[1].sort_index], ['New', true, 2]); assert.deepEqual(await o.queue('other'), []);
  online = true; const later = new Outbox(store, rpc, 'phone'); await Promise.all([later.flush(), later.flush()]);          // the app was closed in between
  assert.deepEqual(sent.map((x) => x[0]), ['ct_entry', 'ct_add_item', 'ct_entry', 'ct_submit']); assert.equal(sent[0][1].p_device, 'phone'); assert.equal((await later.queue()).length, 0);
  await store.set(countKey('s'), { uid: 's', status: 'generated', items: [{ uid: 'i', sort_index: 1, count: null, recount: null }] }); await later.add(entry(9)); assert.equal((await store.get(countKey('s'))).items[0].count, 9); sent.pop();
  refuse = 'ct_entry'; await assert.rejects(later.add(entry(3)), /count_submitted/); assert.equal((await later.queue()).length, 0); await Promise.all([later.add({ fn: 'ct_submit', args: { p_session: 's' } }), later.add({ fn: 'ct_submit', args: { p_session: 't' } })]); assert.equal(sent.length, 6);
  const r = withAnswers({ items: [{ uid: 'i', answer: null }, { uid: 'j', answer: 'no' }] }, [{ fn: 'ct_answer', args: { p_session: 's', p_answers: [{ item: 'i', answer: 'yes', reason: 'x', note: null }, { item: 'j', answer: 'yes' }] } }]); assert.deepEqual(r.items.map((i) => i.answer), ['yes', 'no']);
});
