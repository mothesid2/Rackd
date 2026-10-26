// The one place that decides what may enter Cache Storage. Pure functions, imported by the service worker AND by tests.
// Default is "do not cache"; only the explicit allow-lists below can pass, and the deny-list always wins.

export interface ReqLike { url: string; method: string; headers: { get(name: string): string | null } }
export interface ResLike { status: number; type?: string; headers: { get(name: string): string | null } }

/** Anything matching these is never cached, even if an allow rule would otherwise match. */
const DENY_PATH = [
  /\/auth\/v1\//i, /\/storage\/v1\/object\/sign\//i, /\/storage\/v1\/object\/upload\//i, /\/functions\/v1\//i,
  /\/api\/stripe/i, /\/api\/admin/i, /\/api\/onboarding/i, /\/api\/hardware/i, /\/api\/cron/i, /\/api\/storefront\/push/i,
  /\/checkout/i, /\/payment/i, /\/staff-login/i, /\/token/i,
];
const DENY_HOST = [/(^|\.)stripe\.com$/i, /(^|\.)stripe\.network$/i, /challenges\.cloudflare\.com$/i];
const DENY_QUERY = ['token', 'access_token', 'apikey', 'signature', 'sig', 'x-amz-signature', 'jwt', 't'];

export function isDeniedUrl(rawUrl: string): boolean {
  let u: URL;
  try { u = new URL(rawUrl, 'https://app.invalid'); } catch { return true; }
  if (DENY_HOST.some((r) => r.test(u.hostname))) return true;
  if (DENY_PATH.some((r) => r.test(u.pathname))) return true;
  for (const k of u.searchParams.keys()) if (DENY_QUERY.includes(k.toLowerCase())) return true;
  if (/(token|access_token|jwt)=/i.test(u.hash)) return true;                     // hardware order pages carry a fragment token
  return false;
}

/** A user bearer token (staff or customer) rides on the request. The anon key alone (public menu reads) does not count. */
function hasUserCredentials(req: ReqLike, anonKey?: string): boolean {
  const auth = req.headers.get('authorization');
  if (auth) {
    const bearer = auth.replace(/^Bearer\s+/i, '').trim();
    if (!anonKey || bearer !== anonKey) return true;
  }
  return false;
}

export type Route = 'menu' | 'reservations' | 'static' | 'none';

export function classify(rawUrl: string): Route {
  let u: URL;
  try { u = new URL(rawUrl, 'https://app.invalid'); } catch { return 'none'; }
  if (isDeniedUrl(rawUrl)) return 'none';
  if (/\/rest\/v1\/(storefront_menu|storefront_products|storefront_menu_version)\b/.test(u.pathname)) return 'menu';
  if (/\/rest\/v1\/rpc\/(storefront_menu|storefront_menu_v2|storefront_public_info)\b/.test(u.pathname)) return 'menu';
  if (/\/rest\/v1\/(reservations|online_orders|online_order_items|reservation_items)\b/.test(u.pathname)) return 'reservations';
  return 'none';
}

/**
 * May this exchange be stored? `anonKey` is the Supabase anon key so public menu reads (which send it as a bearer) are allowed
 * while staff/customer tokens are not. Reservations carry a user token by nature, so they are stored only in the
 * dedicated snapshot cache, and that cache is wiped on logout (see clearAllCaches). They never enter the shared cache.
 */
export function isCacheable(req: ReqLike, res: ResLike, opts: { anonKey?: string; route?: Route } = {}): boolean {
  if (req.method !== 'GET') return false;
  if (isDeniedUrl(req.url)) return false;
  if (res.status !== 200 || res.type === 'opaque' || res.type === 'error') return false;
  if (res.headers.get('set-cookie')) return false;
  const cc = (res.headers.get('cache-control') ?? '').toLowerCase();
  if (/no-store|private/.test(cc)) return false;
  const route = opts.route ?? classify(req.url);
  if (route === 'none') return false;
  if (route === 'menu') return !hasUserCredentials(req, opts.anonKey);
  if (route === 'reservations') return true;                                       // snapshot cache only, see above
  return true;
}

export const CACHE_NAMES = { menu: 'rackd-menu-v1', snapshots: 'rackd-snapshots-v1' } as const;
export const MENU_MAX_AGE_SECONDS = 60;
export const STALE_HEADER = 'x-rackd-stale';
