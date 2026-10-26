import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { classify, isCacheable, isDeniedUrl } from '../src/cachePolicy';
import { buildManifest } from '../src/manifest';

const ANON = 'anon-key-123';
const H = (o: Record<string, string> = {}) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });
const req = (url: string, headers: Record<string, string> = {}, method = 'GET') => ({ url, method, headers: H(headers) });
const res = (headers: Record<string, string> = {}, status = 200) => ({ status, type: 'basic', headers: H(headers) });

describe('cache policy', () => {
  it('denies auth, signed URLs, functions, payments, tokens in the query or fragment', () => {
    for (const u of [
      'https://x.supabase.co/auth/v1/token?grant_type=password',
      'https://x.supabase.co/storage/v1/object/sign/docs/a.pdf?token=abc',
      'https://x.supabase.co/functions/v1/staff-login',
      'https://x.supabase.co/functions/v1/storefront-checkout',
      'https://js.stripe.com/v3/', 'https://api.stripe.com/v1/payment_intents', 'https://r4ckd.net/api/stripe/webhook',
      'https://r4ckd.net/checkout/', 'https://r4ckd.net/hardware/order-view/#token=abc', 'https://r4ckd.net/api/admin/applications',
      'https://x.supabase.co/rest/v1/rpc/storefront_menu_v2?access_token=zzz', 'https://r4ckd.net/api/storefront/push-subscribe',
    ]) expect(isDeniedUrl(u), u).toBe(true);
  });
  it('classifies only menu and reservation reads', () => {
    expect(classify('https://x.supabase.co/rest/v1/rpc/storefront_menu_v2')).toBe('menu');
    expect(classify('https://x.supabase.co/rest/v1/storefront_menu_version?select=version')).toBe('menu');
    expect(classify('https://x.supabase.co/rest/v1/reservations?select=*')).toBe('reservations');
    expect(classify('https://x.supabase.co/rest/v1/employees_cloud?select=*')).toBe('none');
    expect(classify('https://x.supabase.co/rest/v1/customers')).toBe('none');
    expect(classify('https://r4ckd.net/store/')).toBe('none');
  });
  it('menu: anon-key reads are cacheable, user-token reads are not', () => {
    const url = 'https://x.supabase.co/rest/v1/rpc/storefront_menu_v2';
    expect(isCacheable(req(url, { authorization: `Bearer ${ANON}` }), res(), { anonKey: ANON })).toBe(true);
    expect(isCacheable(req(url, { authorization: 'Bearer eyJ.user.token' }), res(), { anonKey: ANON })).toBe(false);
  });
  it('never stores non-GET, errors, opaque, cookies, no-store/private', () => {
    const url = 'https://x.supabase.co/rest/v1/rpc/storefront_menu_v2';
    expect(isCacheable(req(url, {}, 'POST'), res(), { anonKey: ANON })).toBe(false);
    expect(isCacheable(req(url), res({}, 500), { anonKey: ANON })).toBe(false);
    expect(isCacheable(req(url), { status: 200, type: 'opaque', headers: H() }, { anonKey: ANON })).toBe(false);
    expect(isCacheable(req(url), res({ 'set-cookie': 'a=b' }), { anonKey: ANON })).toBe(false);
    expect(isCacheable(req(url), res({ 'cache-control': 'private, max-age=60' }), { anonKey: ANON })).toBe(false);
    expect(isCacheable(req(url), res({ 'cache-control': 'no-store' }), { anonKey: ANON })).toBe(false);
  });
});

describe('manifest', () => {
  it('has installable fields, maskable icon and shortcuts', () => {
    const m = buildManifest({ name: 'Rackd Manage', shortName: 'Manage', description: 'd', themeColor: '#101216', backgroundColor: '#0c0d0f', startUrl: '/', scope: '/', orientation: 'any',
      shortcuts: [{ name: 'Orders', url: '/?tab=orders' }, { name: 'Sold-out toggles', url: '/?tab=items&filter=sold_out' }] });
    expect(m.display).toBe('standalone');
    expect(m.icons.map((i) => i.purpose)).toEqual(['any', 'any', 'maskable']);
    expect(m.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(m.shortcuts?.map((s) => s.name)).toEqual(['Orders', 'Sold-out toggles']);
  });
});

// ---- run the real built service worker in a sandbox with an in-memory Cache Storage -----------------------------------------
class FakeCache {
  map = new Map<string, Response>();
  async put(r: Request, res: Response) { this.map.set(r.url, res); }
  async match(r: Request) { return this.map.get(r.url)?.clone(); }
  async delete(r: Request) { return this.map.delete(r.url); }
  async keys() { return [...this.map.keys()].map((u) => new Request(u)); }
}
class FakeCaches {
  stores = new Map<string, FakeCache>();
  async open(n: string) { if (!this.stores.has(n)) this.stores.set(n, new FakeCache()); return this.stores.get(n)!; }
  async keys() { return [...this.stores.keys()]; }
  async delete(n: string) { return this.stores.delete(n); }
  async match() { return undefined; }
  async has(n: string) { return this.stores.has(n); }
}

async function loadSw() {
  const out = await build({
    entryPoints: [resolve(__dirname, '../src/sw.ts')], bundle: true, write: false, format: 'iife', platform: 'browser', logLevel: 'silent',
    define: { __RACKD_SW_CONFIG__: JSON.stringify({ offlineUrl: '/offline/', anonKey: ANON, appName: 'T', boardUrl: '/board/' }), 'process.env.NODE_ENV': '"production"' },
  });
  const code = out.outputFiles[0].text.replace(/self\.__WB_MANIFEST/g, '[]');
  const listeners: Record<string, ((e: any) => void)[]> = {};
  const caches = new FakeCaches();
  const calls: string[] = [];
  let online = true;
  const fetchImpl = async (r: Request | string) => {
    const rq = typeof r === 'string' ? new Request(r) : r;
    calls.push(rq.url);
    if (!online) throw new TypeError('offline');
    const body = rq.url.includes('stripe') ? 'pay' : rq.url.includes('sign') ? 'signed' : rq.url.includes('/auth/') ? 'tok' : '[]';
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const selfObj: any = {
    addEventListener: (t: string, f: any) => { (listeners[t] ||= []).push(f); },
    location: new URL('https://app.test/'), registration: {}, clients: { claim: async () => undefined, matchAll: async () => [] },
    skipWaiting: async () => undefined, caches, fetch: fetchImpl,
  };
  const ctx = vm.createContext({ self: selfObj, location: selfObj.location, caches, fetch: fetchImpl, Request, Response, Headers, URL, console, setTimeout, clearTimeout, Promise, Date, indexedDB: undefined, navigator: {} });
  vm.runInContext(code, ctx);
  const doFetch = async (url: string, headers: Record<string, string> = {}) => {
    const request = new Request(url, { headers });
    const waits: Promise<unknown>[] = [];
    let respond: Promise<Response> | undefined;
    const event: any = { request, respondWith: (p: Promise<Response>) => { respond = Promise.resolve(p); }, waitUntil: (p: Promise<unknown>) => waits.push(p) };
    for (const l of listeners.fetch ?? []) { l(event); if (respond) break; }
    const resp = respond ? await respond : await fetchImpl(request);
    await Promise.all(waits);
    return resp;
  };
  const message = async (data: unknown) => {
    const waits: Promise<unknown>[] = [];
    for (const l of listeners.message ?? []) l({ data, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  return { caches, doFetch, message, calls, setOnline: (v: boolean) => { online = v; } };
}

const allCachedUrls = (c: FakeCaches) => [...c.stores.values()].flatMap((s) => [...s.map.keys()]);

describe('service worker (real build, fake Cache Storage)', () => {
  it('never puts auth, signed-URL, Stripe or token responses in Cache Storage', async () => {
    const sw = await loadSw();
    const bad = [
      'https://x.supabase.co/auth/v1/token?grant_type=password', 'https://x.supabase.co/storage/v1/object/sign/docs/a.pdf?token=abc',
      'https://x.supabase.co/functions/v1/staff-login', 'https://api.stripe.com/v1/payment_intents', 'https://app.test/api/stripe/webhook',
      'https://app.test/checkout/', 'https://x.supabase.co/rest/v1/employees_cloud',
    ];
    for (const u of bad) await sw.doFetch(u, { authorization: 'Bearer user.jwt.token' });
    expect(allCachedUrls(sw.caches)).toEqual([]);
  });

  it('caches the public menu, but not when a user token is attached; the key carries no headers', async () => {
    const sw = await loadSw();
    const menu = 'https://x.supabase.co/rest/v1/rpc/storefront_menu_v2';
    await sw.doFetch(menu, { authorization: 'Bearer user.jwt.token', apikey: ANON });
    expect(allCachedUrls(sw.caches)).toEqual([]);
    await sw.doFetch(menu, { authorization: `Bearer ${ANON}`, apikey: ANON });
    expect(allCachedUrls(sw.caches)).toEqual([menu]);
    const stored = (await sw.caches.open('rackd-menu-v1')).map.get(menu)!;
    expect(stored.headers.get('authorization')).toBeNull();
  });

  it('serves a fresh cached menu without hitting the network (60 s max age)', async () => {
    const sw = await loadSw();
    const menu = 'https://x.supabase.co/rest/v1/rpc/storefront_menu_v2';
    const h = { authorization: `Bearer ${ANON}`, apikey: ANON };
    await sw.doFetch(menu, h);
    const before = sw.calls.length;
    await sw.doFetch(menu, h);
    expect(sw.calls.length).toBe(before);
  });

  it('reservations: network first, offline falls back to the last snapshot marked stale', async () => {
    const sw = await loadSw();
    const url = 'https://x.supabase.co/rest/v1/reservations?select=*&location_id=eq.L1';
    const live = await sw.doFetch(url, { authorization: 'Bearer user.jwt.token' });
    expect(live.headers.get('x-rackd-stale')).toBeNull();
    sw.setOnline(false);
    const offline = await sw.doFetch(url, { authorization: 'Bearer user.jwt.token' });
    expect(offline.headers.get('x-rackd-stale')).toBe('1');
    const snap = (await sw.caches.open('rackd-snapshots-v1')).map.get(url)!;
    expect(snap.headers.get('authorization')).toBeNull();
  });

  it('logout (CLEAR_ALL) empties the runtime caches; the page-side clearAllCaches empties everything', async () => {
    const sw = await loadSw();
    await sw.doFetch('https://x.supabase.co/rest/v1/rpc/storefront_menu_v2', { authorization: `Bearer ${ANON}` });
    await sw.doFetch('https://x.supabase.co/rest/v1/reservations?select=*', { authorization: 'Bearer user.jwt.token' });
    expect(allCachedUrls(sw.caches).length).toBe(2);
    await sw.message({ type: 'CLEAR_ALL' });
    expect(allCachedUrls(sw.caches)).toEqual([]);
  });
});
