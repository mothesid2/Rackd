// Rackd Staff: sign-in, files, account deletion and push. Deploy with --no-verify-jwt (it checks its own tokens).
// Secrets: JWT_SECRET, STAFF_APP_URL, STAFF_CRON_KEY; for push APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID (APNS_SANDBOX=1 while
// testing), FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY, STAFF_VAPID_PUBLIC, STAFF_VAPID_PRIVATE, STAFF_VAPID_SUBJECT. Email uses RESEND_API_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import bcrypt from 'https://esm.sh/bcryptjs@2.4.3';
import { clientIp, rateLimited } from '../_shared/rateLimit.ts';
import { sendEmail } from '../_shared/notify.ts';
import { handle, Refused, type Account, type Deps } from './core.ts';
import { dispatch, Pusher, type Device, type Message } from './push.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const url = env('SUPABASE_URL'), jwtSecret = env('JWT_SECRET'), appUrl = env('STAFF_APP_URL').replace(/\/$/, '');
const admin = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const pusher = new Pusher({
  apns: env('APNS_KEY') ? { key: env('APNS_KEY'), keyId: env('APNS_KEY_ID'), teamId: env('APNS_TEAM_ID'), bundleId: env('APNS_BUNDLE_ID'), sandbox: env('APNS_SANDBOX') === '1' } : undefined,
  fcm: env('FCM_PRIVATE_KEY') ? { projectId: env('FCM_PROJECT_ID'), clientEmail: env('FCM_CLIENT_EMAIL'), privateKey: env('FCM_PRIVATE_KEY') } : undefined,
  vapid: env('STAFF_VAPID_PRIVATE') ? { publicKey: env('STAFF_VAPID_PUBLIC'), privateKey: env('STAFF_VAPID_PRIVATE'), subject: env('STAFF_VAPID_SUBJECT') } : undefined,
});
const must = <T>(r: { data: T; error: { message: string; code?: string } | null }): T => {
  if (r.error) throw new Refused(r.error.message, r.error.code === '42501' ? 403 : 400);
  return r.data;
};
const ACCOUNT = 'tenant_id, employee_uid, email, password_hash, session_version, is_active';
async function live(a: Account | null): Promise<Account | null> {
  if (!a) return null;
  const e = must(await admin.from('employees_cloud').select('is_active').eq('tenant_id', a.tenant_id).eq('uid', a.employee_uid).maybeSingle());
  return e && e.is_active !== false ? a : null;
}
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

const deps: Deps = {
  jwtSecret, appUrl, now: Date.now, limited: rateLimited, log: (l) => console.warn(l),
  accountByEmail: async (email) => live(must(await admin.from('staff_accounts').select(ACCOUNT).eq('email', email).maybeSingle()) as Account | null),
  accountOf: async (t, e) => live(must(await admin.from('staff_accounts').select(ACCOUNT).eq('tenant_id', t).eq('employee_uid', e).maybeSingle()) as Account | null),
  setPassword: async (a, hash) => { must(await admin.from('staff_accounts').update({ password_hash: hash, session_version: a.session_version + 1 }).eq('tenant_id', a.tenant_id).eq('employee_uid', a.employee_uid)); },
  touchLogin: async (a) => { must(await admin.from('staff_accounts').update({ last_login_at: new Date().toISOString() }).eq('tenant_id', a.tenant_id).eq('employee_uid', a.employee_uid)); },
  acceptInvite: async (p_code, p_email, p_password_hash) => must(await admin.rpc('staff_accept_invite', { p_code, p_email, p_password_hash })),
  saveToken: async ({ token, ...t }) => { must(await admin.from('staff_tokens').insert({ ...t, token_hash: await sha(token) })); },
  useToken: async (p_token, p_kind) => must(await admin.rpc('staff_use_token', { p_token, p_kind })),
  asUser: async (jwt, fn, args) => must(await createClient(url, env('SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } }).rpc(fn, args)),
  signedUrl: async (bucket, path, seconds) => must(await admin.storage.from(bucket).createSignedUrl(path, seconds))!.signedUrl,
  upload: async (bucket, path, bytes, contentType) => { must(await admin.storage.from(bucket).upload(path, bytes, { contentType })); },
  removeFiles: async (bucket, paths) => { must(await admin.storage.from(bucket).remove(paths)); },
  photosBy: async (t, e) => ((must(await admin.from('feed_posts').select('photo_path').eq('tenant_id', t).eq('author_uid', e).not('photo_path', 'is', null)) ?? []) as { photo_path: string }[]).map((r) => r.photo_path),
  hash: (p) => bcrypt.hashSync(p, 10), compare: (p, h) => bcrypt.compareSync(p, h),
  email: (to, subject, body) => sendEmail(to, subject, `<p style="font-family:sans-serif;white-space:pre-line">${body.replace(/https:\S+/, (u) => `<a href="${u}">${u}</a>`)}</p>`, body),
};

const ORIGINS = new Set(['capacitor://localhost', 'https://localhost', appUrl, ...env('STAFF_EXTRA_ORIGINS').split(',').filter(Boolean)]);
Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin') ?? '';
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Vary: 'Origin', 'Cache-Control': 'no-store',
    ...(ORIGINS.has(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type, apikey', 'Access-Control-Allow-Methods': 'POST' } : {}) };
  const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
  if (!url || !jwtSecret) return reply({ error: 'not_configured' }, 500);
  try {
    const body = await req.json() as Record<string, unknown>;
    if (body.action === 'cron') {                                    // every minute, from pg_cron or any scheduler
      if (!env('STAFF_CRON_KEY') || req.headers.get('x-cron-key') !== env('STAFF_CRON_KEY')) return reply({ error: 'forbidden' }, 403);
      must(await admin.rpc('ta_housekeeping')); must(await admin.rpc('ta_digest_run'));
      return reply(await dispatch({
        claim: async (n) => must(await admin.rpc('staff_push_claim', { p_limit: n })) as (Message & { devices: Device[] })[],
        done: async (p_ids, p_gone) => { must(await admin.rpc('staff_push_done', { p_ids, p_gone })); },
      }, pusher));
    }
    return reply(await handle(deps, body, (req.headers.get('authorization') ?? '').replace(/^Bearer /i, ''), clientIp(req)));
  } catch (e) {
    if (e instanceof Refused) return reply({ error: e.message }, e.status);
    console.error('[staff-app]', e instanceof Error ? e.message : 'error');           // no request contents in logs
    return reply({ error: 'server_error' }, 500);
  }
});
