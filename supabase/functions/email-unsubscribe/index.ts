// Public (deploy with --no-verify-jwt). GET shows a confirm button (so mail scanners that prefetch links don't
// unsubscribe people); POST performs it. POST also serves RFC 8058 one-click (List-Unsubscribe-Post).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { b64urlDecode, verifyUnsub } from '../_shared/unsub.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const page = (body: string, status = 200) => new Response(
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email preferences</title></head>
   <body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:440px;margin:60px auto;padding:0 20px;color:#1c1f24;text-align:center">${body}</body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('EMAIL_UNSUB_SECRET');
  if (!secret) return page('<h2>Unavailable</h2><p>Unsubscribe is not configured.</p>', 500);

  const u = new URL(req.url);
  const tenant = u.searchParams.get('t') || '';
  const sig = u.searchParams.get('s') || '';
  let email = '';
  try { email = b64urlDecode(u.searchParams.get('e') || '').toLowerCase().trim(); } catch { /* invalid */ }
  if (!/^[0-9a-f-]{36}$/i.test(tenant) || !email || !sig || !(await verifyUnsub(secret, tenant, email, sig))) {
    return page('<h2>Invalid link</h2><p>This unsubscribe link is not valid.</p>', 400);
  }

  if (req.method === 'POST') {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { error } = await admin.rpc('apply_email_unsubscribe', { p_tenant: tenant, p_email: email, p_source: 'link' });
    if (error) return page('<h2>Something went wrong</h2><p>Please try again.</p>', 500);
    return page(`<h2>You're unsubscribed</h2><p>${esc(email)} will no longer receive marketing emails.</p>`);
  }
  if (req.method === 'GET') {
    return page(`<h2>Unsubscribe</h2><p>Stop marketing emails to <strong>${esc(email)}</strong>?</p>
      <form method="POST"><button type="submit" style="background:#1c1f24;color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:16px;cursor:pointer">Unsubscribe</button></form>`);
  }
  return page('<h2>Not allowed</h2>', 405);
});
