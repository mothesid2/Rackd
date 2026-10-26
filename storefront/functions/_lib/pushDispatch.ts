// Sends Web Push for an outbox row and reports whether anyone received it (so the caller can fall back to email).
// Payloads carry the customer's first name and an item count only. Nothing else about a customer leaves the database here.

import type { Env } from './env';
import { flags } from './env';
import type { OutboxPayload } from './storefrontEmails';
import { rpc, type FetchLike } from './supabase';
import { sendPush, type PushTarget, type VapidKeys } from './webpush';

export interface PushOutcome { attempted: number; delivered: number; removed: number }

export function vapidFrom(env: Partial<Env>): VapidKeys | null {
  if (!flags(env).pushEnabled) return null;
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'mailto:support@r4ckd.net' };
}

const firstName = (full: string | null | undefined) => {
  const f = (full ?? '').trim().split(/\s+/)[0] ?? '';
  return f ? f.slice(0, 20) : 'A customer';
};
const itemCount = (p: OutboxPayload) => p.reservation.items.filter((i) => !i.is_removed).reduce((n, i) => n + Number(i.qty || 0), 0);

/** The only text that ever goes into a push. Exported so tests can assert exactly what leaves the system. */
export function pushPayload(env: Partial<Env>, audience: 'shop' | 'customer', kind: string, p: OutboxPayload): { title: string; body: string; url: string; tag: string } | null {
  const n = itemCount(p);
  const items = `${n} item${n === 1 ? '' : 's'}`;
  const tag = `res-${p.reservation.code}`;
  if (audience === 'shop' && kind === 'new_reservation') {
    return { title: 'New online order', body: `${firstName(p.reservation.customer_name)} · ${items}`, url: `${(env.MANAGE_BASE_URL || 'https://manage.r4ckd.net').replace(/\/+$/, '')}/board/`, tag };
  }
  if (audience === 'customer' && kind === 'ready') {
    return { title: 'Ready for pickup', body: `${items} at ${p.location_name.slice(0, 40)}`, url: `${(env.APP_BASE_URL || 'https://r4ckd.net').replace(/\/+$/, '')}/orders/`, tag };
  }
  return null;
}

export async function dispatchPush(
  env: Partial<Env>, audience: 'shop' | 'customer', kind: string, reservationId: string, p: OutboxPayload, fetchImpl?: FetchLike,
): Promise<PushOutcome> {
  const out: PushOutcome = { attempted: 0, delivered: 0, removed: 0 };
  const vapid = vapidFrom(env);
  const payload = pushPayload(env, audience, kind, p);
  if (!vapid || !payload) return out;
  const targets = await rpc<PushTarget[]>(env, 'sf_push_targets', { p_reservation: reservationId, p_audience: audience === 'shop' ? 'staff' : 'customer' }, fetchImpl);
  out.attempted = targets.length;
  const results = await Promise.all(targets.map((t) => sendPush(t, payload, vapid, {}, fetchImpl)));
  const gone = results.filter((r) => !r.ok && r.gone).map((r) => r.id);
  const ok = results.filter((r) => r.ok).map((r) => r.id);
  out.delivered = ok.length;
  if (gone.length) { await rpc(env, 'sf_push_remove', { p_ids: gone }, fetchImpl); out.removed = gone.length; }   // 404/410: the browser dropped it
  if (ok.length) await rpc(env, 'sf_push_touch', { p_ids: ok }, fetchImpl);
  return out;
}
