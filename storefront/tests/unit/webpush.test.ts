import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processOutbox } from '../../functions/_lib/storefrontOutbox';
import { pushPayload, vapidFrom } from '../../functions/_lib/pushDispatch';
import type { OutboxPayload } from '../../functions/_lib/storefrontEmails';
import { b64uToBytes, bytesToB64u, encryptPayload, vapidHeader } from '../../functions/_lib/webpush';

const concat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let k = 0; for (const x of p) { o.set(x, k); k += x.length; } return o; };
const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const enc = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const k = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, k, len * 8));
}

/** A browser's side of RFC 8291: derive the key from its own private key + auth secret and decrypt the record. */
async function subscriber() {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const decrypt = async (body: Uint8Array) => {
    const salt = body.slice(0, 16); const idlen = body[20]; const asPub = body.slice(21, 21 + idlen); const ct = body.slice(21 + idlen);
    const asKey = await crypto.subtle.importKey('raw', buf(asPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, kp.privateKey, 256));
    const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), pub, asPub), 32);
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['decrypt']);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(nonce) }, aes, buf(ct)));
    return { text: new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2))), rs: new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0) };
  };
  return { p256dh: bytesToB64u(pub), auth: bytesToB64u(auth), decrypt };
}

async function vapidPair() {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return { publicKey: bytesToB64u(pub), privateKey: jwk.d!, subject: 'mailto:ops@example.test', verifyKey: kp.publicKey };
}

describe('RFC 8291 payload encryption', () => {
  it('round-trips through the subscriber side and uses a 4096 record size', async () => {
    const s = await subscriber();
    const body = await encryptPayload(enc.encode('{"title":"New online order","body":"Cora · 3 items"}'), s.p256dh, s.auth);
    const { text, rs } = await s.decrypt(body);
    expect(text).toBe('{"title":"New online order","body":"Cora · 3 items"}');
    expect(rs).toBe(4096);
  });
  it('is randomised per message and rejects malformed subscription keys', async () => {
    const s = await subscriber();
    const a = await encryptPayload(enc.encode('x'), s.p256dh, s.auth); const b = await encryptPayload(enc.encode('x'), s.p256dh, s.auth);
    expect(bytesToB64u(a)).not.toBe(bytesToB64u(b));
    await expect(encryptPayload(enc.encode('x'), 'AAAA', s.auth)).rejects.toThrow('bad_subscription_keys');
    await expect(encryptPayload(new Uint8Array(5000), s.p256dh, s.auth)).rejects.toThrow('payload_too_large');
  });
});

describe('VAPID (RFC 8292)', () => {
  it('signs an ES256 JWT for the push service origin that verifies with the public key', async () => {
    const v = await vapidPair();
    const h = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', v, 1_800_000_000);
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h)!;
    expect(k).toBe(v.publicKey);
    const [head, claims, sig] = t.split('.');
    expect(JSON.parse(atob(head.replace(/-/g, '+').replace(/_/g, '/')))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(atob(claims.replace(/-/g, '+').replace(/_/g, '/')))).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_800_000_000 + 43200, sub: 'mailto:ops@example.test' });
    expect(b64uToBytes(sig).length).toBe(64);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.verifyKey, buf(b64uToBytes(sig)), enc.encode(`${head}.${claims}`))).toBe(true);
  });
});

const payload = (over: Partial<OutboxPayload['reservation']> = {}): OutboxPayload => ({
  reservation_id: 'res-1',
  reservation: { code: 'AB12', customer_name: 'Cora Customer', subtotal: 25, fee_amount: 1, total: 26, hold_expires_at: new Date().toISOString(), notes: 'my phone is 555-0100',
    items: [{ name: 'Mango', qty: 2, unit_price: 5, line_total: 10 }, { name: 'Mint', qty: 1, unit_price: 5, line_total: 5 }, { name: 'Gone', qty: 9, unit_price: 1, line_total: 9, is_removed: true }], ...over },
  location_name: 'Main St', pickup_instructions: null, notify_email: true, customer_email: 'cora@test.dev', shop_email: 'shop@test.dev',
});

describe('push content', () => {
  it('staff payload is first name + item count + board link, nothing else', () => {
    const p = pushPayload({ MANAGE_BASE_URL: 'https://manage.example.test/' }, 'shop', 'new_reservation', payload());
    expect(p).toEqual({ title: 'New online order', body: 'Cora · 3 items', url: 'https://manage.example.test/board/', tag: 'res-AB12' });
    const all = JSON.stringify(p);
    for (const leak of ['Customer', 'cora@test.dev', '555-0100', '26', 'Mango']) expect(all).not.toContain(leak);
  });
  it('customer ready push is opt-in content only; other kinds send nothing', () => {
    expect(pushPayload({}, 'customer', 'ready', payload())).toMatchObject({ title: 'Ready for pickup', body: '3 items at Main St' });
    expect(pushPayload({}, 'customer', 'cancelled', payload())).toBeNull();
    expect(pushPayload({}, 'shop', 'something_else', payload())).toBeNull();
  });
  it('is off unless PUSH_ENABLED is exactly true and keys exist', () => {
    const keys = { VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b' };
    expect(vapidFrom(keys)).toBeNull();
    expect(vapidFrom({ ...keys, PUSH_ENABLED: 'yes' })).toBeNull();
    expect(vapidFrom({ PUSH_ENABLED: 'true' })).toBeNull();
    expect(vapidFrom({ ...keys, PUSH_ENABLED: 'TRUE' })).toMatchObject({ publicKey: 'a', subject: 'mailto:support@r4ckd.net' });
  });
});

describe('outbox with push', () => {
  let sent: any[]; let emails: any[]; let removed: string[][]; let touched: string[][]; let done: any[]; let targets: any[]; let pushStatus: Record<string, number>; let claimed: any[];
  let env: any;
  beforeEach(async () => {
    const v = await vapidPair();
    env = { SUPABASE_URL: 'https://p.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', RESEND_API_KEY: 're_x', PUSH_ENABLED: 'true', VAPID_PUBLIC_KEY: v.publicKey, VAPID_PRIVATE_KEY: v.privateKey };
    sent = []; emails = []; removed = []; touched = []; done = []; pushStatus = {}; claimed = [];
    const s1 = await subscriber(); const s2 = await subscriber();
    targets = [
      { id: 't1', endpoint: 'https://push.example.test/a', p256dh: s1.p256dh, auth: s1.auth },
      { id: 't2', endpoint: 'https://push.example.test/b', p256dh: s2.p256dh, auth: s2.auth },
    ];
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (input: any, init?: any) => {
      const url = String(input); const ok = (b: unknown, st = 200) => new Response(JSON.stringify(b), { status: st });
      if (url.includes('/rpc/sf_outbox_claim')) return ok(claimed);
      if (url.includes('/rpc/sf_outbox_done')) { done.push(JSON.parse(init.body)); return ok(null); }
      if (url.includes('/rpc/sf_push_targets')) return ok(targets);
      if (url.includes('/rpc/sf_push_remove')) { removed.push(JSON.parse(init.body).p_ids); return ok(1); }
      if (url.includes('/rpc/sf_push_touch')) { touched.push(JSON.parse(init.body).p_ids); return ok(null); }
      if (url.includes('push.example.test')) { sent.push({ url, headers: init.headers }); return new Response('', { status: pushStatus[url] ?? 201 }); }
      if (url.includes('resend.com')) { emails.push(JSON.parse(init.body)); return ok({ id: 'em' }); }
      throw new Error('unexpected ' + url);
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const row = (audience: 'shop' | 'customer', kind: string) => ({ id: 1, kind, audience, payload: payload() });

  it('a delivered staff push replaces the email', async () => {
    claimed = [row('shop', 'new_reservation')];
    const s = await processOutbox(env, 10);
    expect(s).toMatchObject({ pushed: 1, sent: 0 });
    expect(sent).toHaveLength(2);
    expect(sent[0].headers['Content-Encoding']).toBe('aes128gcm');
    expect(sent[0].headers.Authorization).toMatch(/^vapid t=/);
    expect(emails).toHaveLength(0);
    expect(done).toEqual([{ p_id: 1, p_ok: true }]);
    expect(touched[0].sort()).toEqual(['t1', 't2']);
  });
  it('falls back to email when there are no subscriptions or every push fails', async () => {
    claimed = [row('shop', 'new_reservation')]; targets = [];
    expect(await processOutbox(env, 10)).toMatchObject({ pushed: 0, sent: 1 });
    expect(emails).toHaveLength(1);
    claimed = [row('shop', 'new_reservation')];
    targets = [{ id: 't9', endpoint: 'https://push.example.test/z', p256dh: (await subscriber()).p256dh, auth: bytesToB64u(new Uint8Array(16)) }];
    pushStatus['https://push.example.test/z'] = 500;
    expect(await processOutbox(env, 10)).toMatchObject({ pushed: 0, sent: 1 });
    expect(removed).toEqual([]);                                           // a 500 is not "gone"
  });
  it('removes subscriptions the push service reports as gone (404/410) but still counts the live ones', async () => {
    claimed = [row('shop', 'new_reservation')];
    pushStatus['https://push.example.test/a'] = 410;
    const s = await processOutbox(env, 10);
    expect(removed).toEqual([['t1']]);
    expect(touched).toEqual([['t2']]);
    expect(s.pushed).toBe(1);
  });
  it('customer opt-in push is additional: the email still goes out', async () => {
    claimed = [row('customer', 'ready')];
    const s = await processOutbox(env, 10);
    expect(sent.length).toBe(2);
    expect(emails).toHaveLength(1);
    expect(s).toMatchObject({ pushed: 1, sent: 1 });
  });
  it('does nothing push-related when the flag is off', async () => {
    claimed = [row('shop', 'new_reservation')];
    const s = await processOutbox({ ...env, PUSH_ENABLED: 'false' }, 10);
    expect(sent).toHaveLength(0);
    expect(s).toMatchObject({ pushed: 0, sent: 1 });
  });
});
