// Drains storefront_outbox: claims rows (row-locked, attempt-counted), emails them, records the result.
// Safe to run concurrently (rows are claimed with SKIP LOCKED) and repeatedly (a sent row is never re-sent).

import { sendEmail } from './email';
import { dispatchPush } from './pushDispatch';
import type { Env } from './env';
import { safeLog } from './redact';
import { customerReservationEmail, shopNewReservationEmail, type CustomerKind, type OutboxPayload } from './storefrontEmails';
import { rpc, type FetchLike } from './supabase';

interface Claimed {
  id: number;
  kind: string;
  audience: 'shop' | 'customer';
  payload: OutboxPayload;
}

export interface OutboxSummary { claimed: number; sent: number; skipped: number; failed: number; pushed: number }

export async function processOutbox(env: Partial<Env>, limit = 20, fetchImpl?: FetchLike): Promise<OutboxSummary> {
  const rows = await rpc<Claimed[]>(env, 'sf_outbox_claim', { p_limit: limit }, fetchImpl);
  const s: OutboxSummary = { claimed: rows.length, sent: 0, skipped: 0, failed: 0, pushed: 0 };
  for (const row of rows) {
    const p = row.payload;
    // Web Push first (a no-op unless PUSH_ENABLED and keys are set). Staff: a delivered push replaces the email, and email is
    // the fallback when nobody could be reached. Customers who opted in get the 'ready' push in addition to their email.
    let pushedToStaff = false;
    if (p.reservation_id) {
      try {
        const o = await dispatchPush(env, row.audience, row.kind, p.reservation_id, p, fetchImpl);
        if (o.delivered > 0) { s.pushed++; pushedToStaff = row.audience === 'shop'; }
      } catch { /* push is best effort; email below still runs */ }
    }
    if (pushedToStaff) { await rpc(env, 'sf_outbox_done', { p_id: row.id, p_ok: true }, fetchImpl); continue; }
    let to: string | null;
    let mail: ReturnType<typeof shopNewReservationEmail>;
    if (row.audience === 'shop') {
      // a shop that switched email notifications off still sees the order on its board
      if (!p.notify_email) { await rpc(env, 'sf_outbox_done', { p_id: row.id, p_ok: true }, fetchImpl); s.skipped++; continue; }
      to = p.shop_email;
      mail = shopNewReservationEmail(env, p);
    } else {
      to = p.customer_email;
      mail = customerReservationEmail(row.kind as CustomerKind, p);
    }
    if (!to) {
      // nobody to tell: close the row instead of retrying forever
      await rpc(env, 'sf_outbox_done', { p_id: row.id, p_ok: true }, fetchImpl);
      s.skipped++;
      continue;
    }
    const r = await sendEmail(env, { to, ...mail }, fetchImpl);
    if (r.sent) {
      await rpc(env, 'sf_outbox_done', { p_id: row.id, p_ok: true }, fetchImpl);
      s.sent++;
    } else {
      await rpc(env, 'sf_outbox_done', { p_id: row.id, p_ok: false, p_error: r.reason ?? 'send failed' }, fetchImpl);
      s.failed++;
    }
  }
  if (rows.length) safeLog('info', 'storefront outbox run', s);
  return s;
}
