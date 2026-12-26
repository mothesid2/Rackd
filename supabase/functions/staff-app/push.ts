// One notification service for iPhones (APNs), Android phones (FCM) and browsers (Web Push). WebCrypto only.
import { b64uToBytes, bytesToB64u, sendPush, type VapidKeys } from '../_shared/webpush.ts';

export interface Device { id: string; platform: 'ios' | 'android' | 'web'; token: string; p256dh: string | null; auth: string | null }
export interface Message { id: string; topic: string; title: string; body: string; link: string | null }
export interface PushConfig {
  apns?: { key: string; keyId: string; teamId: string; bundleId: string; sandbox?: boolean };
  fcm?: { projectId: string; clientEmail: string; privateKey: string };
  vapid?: VapidKeys;
}
export type Sent = 'ok' | 'gone' | 'retry' | 'off';
type Fetch = typeof fetch;

/** Android channels the app creates; people can switch each off in the phone's settings. */
export const CHANNELS: Record<string, string> = { shifts: 'shifts', time: 'shifts', stock: 'stock', feed: 'feed' };

const enc = new TextEncoder();
const seg = (o: unknown) => bytesToB64u(enc.encode(JSON.stringify(o)));
function pemBytes(pem: string): ArrayBuffer {
  const b = b64uToBytes(pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '').replace(/=+$/, ''));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}
async function signed(alg: 'ES256' | 'RS256', head: Record<string, unknown>, claims: Record<string, unknown>, pem: string): Promise<string> {
  const p = alg === 'ES256' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('pkcs8', pemBytes(pem), p, false, ['sign']);
  const input = `${seg({ alg, typ: 'JWT', ...head })}.${seg(claims)}`;
  const sig = await crypto.subtle.sign(alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5', key, enc.encode(input));
  return `${input}.${bytesToB64u(new Uint8Array(sig))}`;
}

export class Pusher {
  private apnsToken?: { value: string; at: number };
  private fcmToken?: { value: string; until: number };
  private cfg: PushConfig;
  private http: Fetch;
  private now: () => number;
  constructor(cfg: PushConfig, http: Fetch = fetch, now: () => number = Date.now) { this.cfg = cfg; this.http = http; this.now = now; }

  async send(d: Device, m: Message): Promise<Sent> {
    try {
      if (d.platform === 'ios') return await this.ios(d, m);
      if (d.platform === 'android') return await this.android(d, m);
      if (!this.cfg.vapid || !d.p256dh || !d.auth) return 'off';
      const r = await sendPush({ id: d.id, endpoint: d.token, p256dh: d.p256dh, auth: d.auth }, { title: m.title, body: m.body, url: m.link ?? '/', tag: m.id }, this.cfg.vapid, { urgency: 'normal' }, this.http);
      return r.ok ? 'ok' : r.gone ? 'gone' : 'retry';
    } catch { return 'retry'; }
  }

  private async ios(d: Device, m: Message): Promise<Sent> {
    const c = this.cfg.apns; if (!c) return 'off';
    if (!this.apnsToken || this.now() - this.apnsToken.at > 40 * 60_000) {       // Apple wants the same token reused for 20 to 60 minutes
      this.apnsToken = { value: await signed('ES256', { kid: c.keyId }, { iss: c.teamId, iat: Math.floor(this.now() / 1000) }, c.key), at: this.now() };
    }
    const res = await this.http(`https://${c.sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com'}/3/device/${encodeURIComponent(d.token)}`, {
      method: 'POST',
      headers: { authorization: `bearer ${this.apnsToken.value}`, 'apns-topic': c.bundleId, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-id': m.id, 'apns-expiration': String(Math.floor(this.now() / 1000) + 86_400) },
      body: JSON.stringify({ aps: { alert: { title: m.title, body: m.body }, sound: 'default', 'thread-id': m.topic }, link: m.link ?? '/' }),
    });
    if (res.ok) return 'ok';
    const reason = ((await res.json().catch(() => ({}))) as { reason?: string }).reason;
    return res.status === 410 || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic' ? 'gone' : 'retry';
  }

  private async android(d: Device, m: Message): Promise<Sent> {
    const c = this.cfg.fcm; if (!c) return 'off';
    if (!this.fcmToken || this.now() > this.fcmToken.until) {
      const iat = Math.floor(this.now() / 1000);
      const assertion = await signed('RS256', {}, { iss: c.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 }, c.privateKey);
      const r = await this.http('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
      if (!r.ok) return 'retry';
      const t = await r.json() as { access_token: string; expires_in: number };
      this.fcmToken = { value: t.access_token, until: this.now() + (t.expires_in - 120) * 1000 };
    }
    const res = await this.http(`https://fcm.googleapis.com/v1/projects/${c.projectId}/messages:send`, {
      method: 'POST', headers: { authorization: `Bearer ${this.fcmToken.value}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token: d.token, notification: { title: m.title, body: m.body }, data: { link: m.link ?? '/' }, android: { priority: 'HIGH', ttl: '86400s', notification: { channel_id: CHANNELS[m.topic] ?? 'shifts', tag: m.id } } } }),
    });
    if (res.ok) return 'ok';
    const e = (await res.json().catch(() => ({}))) as { error?: { details?: { errorCode?: string }[] } };
    return res.status === 404 || e.error?.details?.some((x) => x.errorCode === 'UNREGISTERED') ? 'gone' : 'retry';
  }
}

export interface PushStore {
  claim(limit: number): Promise<(Message & { devices: Device[] })[]>;
  done(ids: string[], gone: string[]): Promise<void>;
}
/** Sends what is waiting. A message counts as sent once every device answered; otherwise the store offers it again later. */
export async function dispatch(store: PushStore, pusher: Pusher, limit = 50): Promise<{ sent: number; gone: number; later: number }> {
  const list = await store.claim(limit), done: string[] = [], gone: string[] = [];
  let sent = 0;
  await Promise.all(list.map(async (m) => {
    const results = await Promise.all(m.devices.map(async (d) => { const r = await pusher.send(d, m); if (r === 'gone') gone.push(d.id); if (r === 'ok') sent++; return r; }));
    if (!results.includes('retry') || results.includes('ok')) done.push(m.id);       // one device got it: do not buzz it twice
  }));
  if (done.length || gone.length) await store.done(done, gone);
  return { sent, gone: gone.length, later: list.length - done.length };
}
