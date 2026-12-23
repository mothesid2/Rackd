// Marketing email via Resend. Caller must be a signed-in register (JWT). Consent is verified HERE from
// customers_cloud.opt_in_email (RLS-scoped to the caller's tenant), never trusted from the client, and every
// recipient is checked against the suppression list. Each message carries a signed one-click unsubscribe link.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { CORS, json } from '../_shared/notify.ts';
import { unsubLink } from '../_shared/unsub.ts';

type Recipient = { email: string; first_name?: string; vars?: Record<string, string> };
const MAX_RECIPIENTS = 2000;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fill = (t: string, r: Recipient) =>
  t.replace(/\{\{\s*first_name\s*\}\}/gi, r.first_name || 'there')
   .replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => r.vars?.[k] ?? '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const svc = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const resendKey = Deno.env.get('RESEND_MARKETING_API_KEY') || Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('RESEND_MARKETING_FROM'); // must be a dedicated marketing subdomain, e.g. "Name <news@mail.example.com>"
  const unsubSecret = Deno.env.get('EMAIL_UNSUB_SECRET');
  if (!resendKey || !from || !unsubSecret) return json({ error: 'Email marketing is not configured on the server yet.' }, 503);

  let body: {
    kind?: string; subject?: string; message?: string; recipients?: Recipient[];
    business?: { name?: string; address?: string }; test_to?: string;
  };
  try { body = await req.json(); } catch { return json({ error: 'invalid JSON' }, 400); }

  const kind = ['blast', 'birthday', 'nudge', 'test'].includes(body.kind || '') ? body.kind! : 'blast';
  const subject = String(body.subject || '').trim().slice(0, 150);
  const message = String(body.message || '').trim().slice(0, 5000);
  const bizName = String(body.business?.name || '').trim();
  const bizAddr = String(body.business?.address || '').trim();
  if (!subject || !message) return json({ error: 'Subject and message are required.' }, 400);
  // CAN-SPAM + Resend policy: a real sender identity and physical address must be in every bulk email.
  if (!bizName || bizName.toLowerCase() === 'my store' || !bizAddr) {
    return json({ error: 'Set your store name and address in Settings → Receipt first. Marketing email must include them.' }, 400);
  }

  const staff = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } });
  const { data: tenant, error: tErr } = await staff.rpc('current_tenant_id');
  if (tErr || !tenant) return json({ error: 'not authorized' }, 401);
  const admin = createClient(url, svc, { auth: { persistSession: false } });

  // Test send: to the manager's own address only, no consent check, no unsubscribe write.
  const isTest = kind === 'test';
  let wanted: Recipient[] = [];
  if (isTest) {
    const to = String(body.test_to || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json({ error: 'Valid test address required.' }, 400);
    wanted = [{ email: to, first_name: 'Test' }];
  } else {
    const seen = new Set<string>();
    for (const r of body.recipients ?? []) {
      const e = String(r?.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || seen.has(e)) continue;
      seen.add(e); wanted.push({ email: e, first_name: r.first_name, vars: r.vars });
    }
    if (!wanted.length) return json({ error: 'No recipients.' }, 400);
    if (wanted.length > MAX_RECIPIENTS) return json({ error: `Too many recipients (max ${MAX_RECIPIENTS} per send).` }, 400);
  }
  const requested = wanted.length;

  let suppressed = 0;
  let toSend = wanted;
  if (!isTest) {
    // 1. Consent: only addresses on an opted-in customer record of THIS tenant (RLS-scoped client).
    const optedIn = new Set<string>();
    for (let i = 0; i < wanted.length; i += 200) {
      const chunk = wanted.slice(i, i + 200).map((r) => r.email);
      const { data } = await staff.rpc('email_optins', { p_emails: chunk });
      for (const row of (data ?? []) as { email: string }[]) if (row.email) optedIn.add(String(row.email).toLowerCase());
    }
    // 2. Suppression list.
    const unsub = new Set<string>();
    for (let i = 0; i < wanted.length; i += 200) {
      const chunk = wanted.slice(i, i + 200).map((r) => r.email);
      const { data } = await admin.from('email_unsubscribes').select('email').eq('tenant_id', tenant).in('email', chunk);
      for (const row of data ?? []) unsub.add(String(row.email));
    }
    toSend = wanted.filter((r) => optedIn.has(r.email) && !unsub.has(r.email));
    suppressed = requested - toSend.length;
  }

  const base = url.replace(/\/$/, '');
  const footerAddr = esc(bizAddr).replace(/\n/g, '<br>');
  let sent = 0, failed = 0;

  for (let i = 0; i < toSend.length; i += 100) {
    const batch = await Promise.all(toSend.slice(i, i + 100).map(async (r) => {
      const link = await unsubLink(base, unsubSecret, tenant as string, r.email);
      const text = fill(message, r);
      const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1c1f24">
        <div style="font-size:20px;font-weight:700;margin-bottom:16px">${esc(bizName)}</div>
        <div style="font-size:15px;line-height:1.6;white-space:pre-wrap">${esc(text)}</div>
        <div style="font-size:12px;color:#8a9099;margin-top:28px;border-top:1px solid #eee;padding-top:14px;line-height:1.6">
          You're receiving this because you signed up for marketing emails from ${esc(bizName)}.<br>
          ${esc(bizName)} · ${footerAddr}<br>
          For adults 21+ only. <a href="${link}" style="color:#8a9099">Unsubscribe</a>
        </div></div>`;
      const plain = `${text}\n\n--\nYou're receiving this because you signed up for marketing emails from ${bizName}.\n${bizName} · ${bizAddr}\nFor adults 21+ only. Unsubscribe: ${link}`;
      return {
        from, to: [r.email], subject: fill(subject, r), html, text: plain,
        headers: { 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      };
    }));
    try {
      const r = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
      });
      if (r.ok) sent += batch.length;
      else { failed += batch.length; console.error('[email-blast] Resend', r.status, await r.text().catch(() => '')); }
    } catch (e) { failed += batch.length; console.error('[email-blast] threw', String(e)); }
  }

  await admin.from('email_blast_log').insert({
    tenant_id: tenant, kind, subject, requested_count: requested, sent_count: sent, suppressed_count: suppressed, failed_count: failed,
  });
  return json({ sent, suppressed, failed, requested });
});
