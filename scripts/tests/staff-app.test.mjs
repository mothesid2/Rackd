import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { handle, readJwt, signJwt, Refused, ACCESS_SECONDS, DOC_URL_SECONDS } from '../../supabase/functions/staff-app/core.ts';
import { Pusher, dispatch } from '../../supabase/functions/staff-app/push.ts';
const bcrypt = createRequire(import.meta.url)('bcryptjs');

const T = '11111111-1111-1111-1111-111111111111', E = 'eeeeeeee-0000-0000-0000-000000000003', DOC = 'dddddddd-0000-0000-0000-000000000001';
function world(over = {}) {
  let now = 1_800_000_000_000; const hits = new Map(), tokens = new Map(), log = [];
  const account = { tenant_id: T, employee_uid: E, email: 'sam@example.com', password_hash: bcrypt.hashSync('correct horse', 4), session_version: 1, is_active: true };
  const d = {
    jwtSecret: 's3cret', appUrl: 'https://staff.example', now: () => now, limited: (k, n) => { hits.set(k, (hits.get(k) ?? 0) + 1); return hits.get(k) > n; },
    accountByEmail: async (e) => (e === account.email ? account : null), accountOf: async (t, e) => (t === T && e === E ? account : null),
    setPassword: async (a, h) => { account.password_hash = h; account.session_version++; }, touchLogin: async () => {},
    acceptInvite: async (c) => { if (c !== 'GOOD') throw new Refused('invite_invalid'); return { tenant_id: T, employee_uid: E }; },
    saveToken: async (t) => { tokens.set(t.token, t); }, useToken: async (k, kind) => { const t = tokens.get(k); if (!t || t.kind !== kind || t.used || Date.parse(t.expires_at) < now) return null; t.used = true; return t; },
    asUser: async (jwt, fn, args) => { log.push([fn, args]); if (fn === 'ta_doc_open') return `${T}/${E}/a.pdf`; if (fn === 'ta_photo_paths') return [{ id: DOC, path: 'x.jpg' }]; return 'id'; },
    signedUrl: async (b, p, s) => { log.push(['sign', b, p, s]); return 'https://files/' + p; }, upload: async (b, p) => { log.push(['upload', b, p]); }, removeFiles: async (b, p) => { log.push(['remove', b, p]); },
    photosBy: async () => ['p1.jpg'], hash: (p) => bcrypt.hashSync(p, 4), compare: (p, h) => bcrypt.compareSync(p, h), email: async (to, s, t) => { log.push(['email', to, t]); return true; }, log: (l) => { log.push(['log', l]); }, ...over,
  };
  return { d, account, tokens, log, tick: (ms) => { now += ms; }, go: (body, bearer = '') => handle(d, body, bearer, '1.2.3.4') };
}
const refused = (p, code) => assert.rejects(p, (e) => { assert.equal(e.message, code); return true; });

test('sign in gives a short token that existing row rules ignore', async () => {
  const w = world();
  await refused(w.go({ action: 'sign_in', email: 'sam@example.com', password: 'wrong' }), 'wrong_sign_in');
  await refused(w.go({ action: 'sign_in', email: 'nobody@example.com', password: 'correct horse' }), 'wrong_sign_in');
  const s = await w.go({ action: 'sign_in', email: ' Sam@Example.com ', password: 'correct horse' });
  const c = await readJwt(s.access_token, 's3cret', w.d.now());
  assert.equal(c.kind, 'staff'); assert.equal(c.staff_tenant_id, T); assert.equal('tenant_id' in c, false); assert.equal('sub' in c, false); assert.equal(c.exp - c.iat, ACCESS_SECONDS);
  w.tick(ACCESS_SECONDS * 1000 + 1000); assert.equal(await readJwt(s.access_token, 's3cret', w.d.now()), null);
  assert.equal(await readJwt(s.access_token, 'other', 0), null);
});
test('guessing is slowed down', async () => {
  const w = world(); for (let i = 0; i < 8; i++) await refused(w.go({ action: 'sign_in', email: 'sam@example.com', password: 'x' }), 'wrong_sign_in');
  await refused(w.go({ action: 'sign_in', email: 'sam@example.com', password: 'correct horse' }), 'too_many_attempts');
});
test('switched-off accounts are out', async () => {
  const w = world(), s = await w.go({ action: 'sign_in', email: 'sam@example.com', password: 'correct horse' });
  w.account.is_active = false;
  await refused(w.go({ action: 'refresh', refresh_token: s.refresh_token }), 'account_off');
  await refused(w.go({ action: 'open_doc', id: DOC }, s.access_token), 'sign_in_again');
  await refused(w.go({ action: 'sign_in', email: 'sam@example.com', password: 'correct horse' }), 'wrong_sign_in');
});
test('refresh tokens rotate; only a confirmation sets confirmed_at', async () => {
  const w = world(), s = await w.go({ action: 'sign_in', email: 'sam@example.com', password: 'correct horse' });
  const r = await w.go({ action: 'refresh', refresh_token: s.refresh_token });
  assert.equal((await readJwt(r.access_token, 's3cret', w.d.now())).confirmed_at, undefined);
  await refused(w.go({ action: 'refresh', refresh_token: s.refresh_token }), 'sign_in_again');
  assert.ok((await readJwt((await w.go({ action: 'confirm_device', refresh_token: r.refresh_token })).access_token, 's3cret', w.d.now())).confirmed_at);
  await refused(w.go({ action: 'confirm', password: 'nope' }, r.access_token), 'wrong_password');
  assert.ok((await readJwt((await w.go({ action: 'confirm', password: 'correct horse' }, r.access_token)).access_token, 's3cret', w.d.now())).confirmed_at);
});
test('email links: same answer for unknown addresses, work once, expire', async () => {
  const w = world();
  assert.deepEqual(await w.go({ action: 'request_link', email: 'nobody@example.com' }), { ok: true }); assert.equal(w.log.length, 0);
  assert.deepEqual(await w.go({ action: 'request_link', email: 'sam@example.com' }), { ok: true });
  const token = w.log[0][2].match(/\/link\/(\S+)/)[1];
  assert.ok((await w.go({ action: 'use_link', token })).access_token); await refused(w.go({ action: 'use_link', token }), 'link_invalid');
  await w.go({ action: 'request_link', email: 'sam@example.com' }); w.tick(16 * 60_000);
  await refused(w.go({ action: 'use_link', token: w.log[1][2].match(/\/link\/(\S+)/)[1] }), 'link_invalid');
});
test('invites and password change', async () => {
  const w = world();
  await refused(w.go({ action: 'accept_invite', code: 'GOOD', email: 'sam@example.com', password: 'short' }), 'password_too_short');
  await refused(w.go({ action: 'accept_invite', code: 'BAD', email: 'sam@example.com', password: 'long enough 1' }), 'invite_invalid');
  const s = await w.go({ action: 'accept_invite', code: 'GOOD', email: 'sam@example.com', password: 'long enough 1' });
  await w.go({ action: 'change_password', password: 'correct horse', new_password: 'another long one' }, s.access_token);
  await refused(w.go({ action: 'open_doc', id: DOC }, s.access_token), 'sign_in_again');           // old devices are signed out
});
test('documents: short link, owner-only PDF upload, cleaned up on failure', async () => {
  const w = world(), s = await w.go({ action: 'sign_in', email: 'sam@example.com', password: 'correct horse' });
  assert.equal((await w.go({ action: 'open_doc', id: DOC }, s.access_token)).seconds, DOC_URL_SECONDS); assert.equal(w.log.at(-1)[3], 60);
  const pdf = Buffer.from('%PDF-1.7 x').toString('base64');
  const deny = world({ asUser: async () => { throw new Refused('forbidden', 403); } });
  const bearer = await signJwt({ kind: 'owner', tenant_id: T, exp: 2e9 }, 's3cret');
  await refused(deny.go({ action: 'upload_doc', employee_uid: E, year: 2025, type: 'w2', file: pdf }, bearer), 'forbidden'); assert.ok(!deny.log.some((l) => l[0] === 'upload'));
  await refused(w.go({ action: 'upload_doc', employee_uid: E, year: 2025, type: 'w2', file: Buffer.from('<html>').toString('base64') }, bearer), 'pdf_only');
  await w.go({ action: 'upload_doc', employee_uid: E, year: 2025, type: 'w2', file: pdf }, bearer);
  assert.ok(w.log.find((l) => l[0] === 'upload')[2].startsWith(`${T}/${E}/`));
  const half = world({ asUser: async (_j, fn) => { if (fn === 'ta_doc_add') throw new Refused('employee_not_found'); return 'x'; } });
  await refused(half.go({ action: 'upload_doc', employee_uid: E, year: 2025, type: 'w2', file: pdf }, bearer), 'employee_not_found'); assert.equal(half.log.at(-1)[0], 'remove');
  await refused(w.go({ action: 'open_doc', id: DOC }, 'junk'), 'sign_in_again');
});
test('photos are checked by content; deleting an account needs the password and removes photos', async () => {
  const w = world(), s = await w.go({ action: 'sign_in', email: 'sam@example.com', password: 'correct horse' });
  await refused(w.go({ action: 'upload_photo', file: Buffer.from('<svg onload=x>').toString('base64') }, s.access_token), 'image_only');
  assert.match((await w.go({ action: 'upload_photo', file: Buffer.from([255, 216, 255, 1]).toString('base64') }, s.access_token)).path, /\.jpg$/);
  await refused(w.go({ action: 'delete_account', password: 'x' }, s.access_token), 'wrong_password');
  await w.go({ action: 'delete_account', password: 'correct horse' }, s.access_token);
  assert.deepEqual(w.log.at(-1), ['remove', 'team-photos', ['p1.jpg']]);
});

const pem = async (alg) => { const k = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']); return { k, pem: `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey('pkcs8', k.privateKey)).toString('base64').replace(/.{64}/g, '$&\n')}\n-----END PRIVATE KEY-----` }; };
test('push: Apple and Google requests are signed and say when a device is gone', async () => {
  const ec = await pem({ name: 'ECDSA', namedCurve: 'P-256' }), rsa = await pem({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' });
  const calls = []; let ios = new Response('{}'), fcm = new Response('{}');
  const http = async (u, o) => { calls.push([u, o]); return u.includes('oauth2') ? Response.json({ access_token: 'g', expires_in: 3600 }) : u.includes('apple') ? ios : fcm; };
  const p = new Pusher({ apns: { key: ec.pem, keyId: 'K', teamId: 'TEAM', bundleId: 'com.x' }, fcm: { projectId: 'p', clientEmail: 'c@x', privateKey: rsa.pem.replace(/\n/g, '\\n') } }, http);
  const m = { id: DOC, topic: 'stock', title: 'Low stock', body: 'Low stock: Trail Mix', link: '/inventory' }, dev = (platform) => ({ id: platform, platform, token: 'tok', p256dh: null, auth: null });
  assert.equal(await p.send(dev('ios'), m), 'ok');
  const [h, c, s] = calls[0][1].headers.authorization.slice(7).split('.');
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, ec.k.publicKey, Buffer.from(s, 'base64url'), Buffer.from(`${h}.${c}`)));
  assert.deepEqual(JSON.parse(calls[0][1].body).aps.alert, { title: 'Low stock', body: 'Low stock: Trail Mix' });
  ios = new Response('{"reason":"Unregistered"}', { status: 410 }); assert.equal(await p.send(dev('ios'), m), 'gone');
  assert.equal(await p.send(dev('android'), m), 'ok'); assert.equal(JSON.parse(calls.at(-1)[1].body).message.android.notification.channel_id, 'stock');
  fcm = new Response('{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}', { status: 404 }); assert.equal(await p.send(dev('android'), m), 'gone');
  assert.equal(calls.filter((x) => x[0].includes('oauth2')).length, 1); assert.equal(await p.send(dev('web'), m), 'off');
});
test('push queue: done when delivered, offered again when every device failed', async () => {
  const p = { send: async (d) => d.r }, out = [];
  const mk = (id, ...r) => ({ id, topic: 'feed', title: '', body: '', link: null, devices: r.map((x, i) => ({ id: id + i, r: x })) });
  const res = await dispatch({ claim: async () => [mk('a', 'ok', 'retry'), mk('b', 'retry'), mk('c', 'gone'), mk('d')], done: async (...x) => { out.push(x); } }, p);
  assert.deepEqual([out[0][0].sort(), out[0][1]], [['a', 'c', 'd'], ['c0']]); assert.deepEqual(res, { sent: 1, gone: 1, later: 1 });
});
test('the web push code is the same as the storefront copy', () => {
  const body = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => !/FetchLike( =| })/.test(l)).join('\n');
  assert.equal(body('../../supabase/functions/_shared/webpush.ts'), body('../../storefront/functions/_lib/webpush.ts'));
});
test('crash reports: one short line, no addresses, not unlimited', async () => {
  const w = world(); await w.go({ action: 'crash', at: 'time.tsx:10\nforged line', s: 'failed for sam@example.com ' + 'x'.repeat(900) });
  assert.match(w.log[0][1], /\(email\)/); assert.ok(!/sam@|\n/.test(w.log[0][1])); assert.ok(w.log[0][1].length < 430);
  for (let i = 0; i < 9; i++) await w.go({ action: 'crash', at: 'a', s: 'b' }).catch(() => {}); assert.equal(w.log.length, 5);
});
test('the app, the portals and the registers only call functions that exist, with arguments that exist', async () => {
  const { FUNCTIONS } = await import('../../src/shared/contract.ts'), { readdirSync, statSync } = await import('node:fs'), root = new URL('../../', import.meta.url);
  const files = (d) => readdirSync(new URL(d, root)).flatMap((f) => { const p = `${d}/${f}`; return statSync(new URL(p, root)).isDirectory() ? files(p) : [p]; });
  let calls = 0;
  for (const f of [...files('staff/src'), ...files('shared-ui'), ...files('supabase/functions/staff-app'), 'src/main/supabase/sync.ts', 'manager-portal/main.js']) {
    const text = readFileSync(new URL(f, root), 'utf8');
    for (const m of text.matchAll(/['"`/]((?:ta|ct)_[a-z_]+)['"`]\s*,\s*\{([^}]*)\}/g)) {
      calls++; const known = FUNCTIONS[m[1]] ?? (/housekeeping|digest_run/.test(m[1]) ? [] : assert.fail(`${f}: ${m[1]} does not exist`));
      for (const a of m[2].matchAll(/\b(p_[a-z_]+)\s*:/g)) assert.ok(known.includes(a[1]), `${f}: ${m[1]} has no ${a[1]}`);
    }
  }
  assert.ok(calls > 80, `only ${calls} calls found`);
});
