// Web Push for Cloudflare Workers: RFC 8291 (aes128gcm payload encryption) + RFC 8292 (VAPID), WebCrypto only.
// The payload is exactly what the caller passes; callers must keep it to first name + item count (see pushDispatch.ts).

type FetchLike = typeof fetch;   // the rest of this file is a copy of storefront/functions/_lib/webpush.ts (npm run test:shared compares them)

export interface PushTarget { id: string; endpoint: string; p256dh: string; auth: string }
export interface VapidKeys { publicKey: string; privateKey: string; subject: string }
export type PushResult = { id: string; ok: true } | { id: string; ok: false; gone: boolean; status: number };

const enc = new TextEncoder();

export const b64uToBytes = (s: string): Uint8Array => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
export const bytesToB64u = (b: Uint8Array): string => {
  let s = ''; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const buf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, length * 8));
}

/** Encrypts `payload` for one subscription. Exposed for tests; `ephemeral` lets tests pin the sender key and salt. */
export async function encryptPayload(
  payload: Uint8Array, p256dh: string, auth: string,
  opts: { ephemeral?: CryptoKeyPair; salt?: Uint8Array } = {},
): Promise<Uint8Array> {
  const uaPublic = b64uToBytes(p256dh);
  const authSecret = b64uToBytes(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length !== 16) throw new Error('bad_subscription_keys');
  const eph = opts.ephemeral ?? (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  const record = concat(payload, new Uint8Array([2]));                       // 0x02 = last record delimiter, no padding
  if (record.length > 4096 - 17) throw new Error('payload_too_large');
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, aes, buf(record)));
  const rs = new Uint8Array([0, 0, 0x10, 0]);                                // record size 4096, big endian
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

async function vapidKey(v: VapidKeys): Promise<CryptoKey> {
  const pub = b64uToBytes(v.publicKey);
  if (pub.length !== 65) throw new Error('bad_vapid_public_key');
  return crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: v.privateKey, x: bytesToB64u(pub.slice(1, 33)), y: bytesToB64u(pub.slice(33, 65)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

export async function vapidHeader(endpoint: string, v: VapidKeys, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64u(enc.encode(JSON.stringify({ aud, exp: nowSeconds + 12 * 3600, sub: v.subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await vapidKey(v), enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${bytesToB64u(sig)}, k=${v.publicKey}`;
}

export async function sendPush(
  target: PushTarget, payload: { title: string; body: string; url: string; tag?: string }, v: VapidKeys,
  opts: { ttl?: number; urgency?: 'high' | 'normal' } = {}, fetchImpl: FetchLike = fetch,
): Promise<PushResult> {
  try {
    const body = await encryptPayload(enc.encode(JSON.stringify(payload)), target.p256dh, target.auth);
    const res = await fetchImpl(target.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(target.endpoint, v), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
        TTL: String(opts.ttl ?? 3600), Urgency: opts.urgency ?? 'high',
      },
      body: buf(body),
    });
    if (res.ok) return { id: target.id, ok: true };
    return { id: target.id, ok: false, gone: res.status === 404 || res.status === 410, status: res.status };
  } catch {
    return { id: target.id, ok: false, gone: false, status: 0 };
  }
}
