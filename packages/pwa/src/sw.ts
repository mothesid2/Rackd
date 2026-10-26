/// <reference lib="webworker" />
// Shared service worker. Built per app by scripts/build-sw.mjs, which injects the precache manifest at self.__WB_MANIFEST
// and the config (offline page, Supabase anon key) from the app's build.
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CACHE_NAMES, classify, isCacheable, MENU_MAX_AGE_SECONDS, STALE_HEADER } from './cachePolicy';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };
declare const __RACKD_SW_CONFIG__: { offlineUrl: string; anonKey: string; appName: string; boardUrl: string; shellUrl: string; shellPaths: string[] };

const cfg = __RACKD_SW_CONFIG__;
const FETCHED_AT = 'x-rackd-fetched-at';

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Headerless key: Cache Storage keeps the request headers it is given, so the Authorization header must never reach it.
const keyFor = (req: Request) => new Request(req.url, { method: 'GET' });

async function store(cacheName: string, req: Request, res: Response, route: 'menu' | 'reservations'): Promise<void> {
  if (!isCacheable({ url: req.url, method: req.method, headers: req.headers }, res, { anonKey: cfg.anonKey, route })) return;
  const headers = new Headers(res.headers);
  headers.set(FETCHED_AT, String(Date.now()));
  const copy = new Response(await res.clone().blob(), { status: res.status, statusText: res.statusText, headers });
  await (await caches.open(cacheName)).put(keyFor(req), copy);
}

function withStale(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set(STALE_HEADER, '1');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// Menu and item reads: stale-while-revalidate, anything older than 60 s is refreshed in the background and on the next read.
registerRoute(({ request, url }) => request.method === 'GET' && classify(url.href) === 'menu', async ({ request, event }) => {
  const cache = await caches.open(CACHE_NAMES.menu);
  const hit = await cache.match(keyFor(request));
  const fetched = hit ? Number(hit.headers.get(FETCHED_AT) ?? 0) : 0;
  const fresh = !!hit && Date.now() - fetched < MENU_MAX_AGE_SECONDS * 1000;
  const network = () => fetch(request).then(async (res) => { await store(CACHE_NAMES.menu, request, res.clone(), 'menu'); return res; });
  if (hit) {
    // Within 60 s serve as is; older entries are served immediately while a refresh runs (stale-while-revalidate).
    if (!fresh) (event as ExtendableEvent).waitUntil(network().catch(() => undefined));
    return hit;
  }
  return network();
});

// Reservations and orders: network first; offline falls back to the last snapshot, marked stale.
registerRoute(({ request, url }) => request.method === 'GET' && classify(url.href) === 'reservations', async ({ request }) => {
  try {
    const res = await fetch(request);
    await store(CACHE_NAMES.snapshots, request, res.clone(), 'reservations');
    return res;
  } catch (err) {
    const hit = await (await caches.open(CACHE_NAMES.snapshots)).match(keyFor(request));
    if (hit) return withStale(hit);
    throw err;
  }
});

// Navigations: network first. Offline, a precached page wins, then the SPA shell for the app's own client-side routes
// (shellPaths), then the offline page. Never a blank browser error page.
const inShell = (path: string) => cfg.shellPaths.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`));
registerRoute(new NavigationRoute(async ({ request, url }) => {
  try { return await fetch(request); }
  catch {
    const own = await matchPrecache(url.pathname);
    if (own) return own;
    if (cfg.shellUrl && inShell(url.pathname)) { const shell = await matchPrecache(cfg.shellUrl); if (shell) return shell; }
    return (await matchPrecache(cfg.offlineUrl)) ?? Response.error();
  }
}));

self.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | undefined;
  if (data?.type === 'SKIP_WAITING') void self.skipWaiting();
  if (data?.type === 'PURGE_MENU') event.waitUntil(caches.delete(CACHE_NAMES.menu));
  // Runtime data caches only; the precached app shell holds no user data.
  if (data?.type === 'CLEAR_ALL') event.waitUntil(Promise.all([caches.delete(CACHE_NAMES.menu), caches.delete(CACHE_NAMES.snapshots)]));
});
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });

// ---------------------------------------------------------------- web push
// Payload is only { title, body, url, tag } (first name + item count). Nothing else about a customer is ever sent.
self.addEventListener('push', (event) => {
  let p: { title?: string; body?: string; url?: string; tag?: string } = {};
  try { p = event.data ? event.data.json() : {}; } catch { p = {}; }
  event.waitUntil(self.registration.showNotification(p.title ?? cfg.appName, {
    body: p.body ?? 'You have a new update.', tag: p.tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
    data: { url: p.url ?? cfg.boardUrl }, requireInteraction: true,
  } as NotificationOptions));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data as { url?: string } | undefined)?.url ?? cfg.boardUrl, self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if (new URL(w.url).origin === self.location.origin) { await w.focus(); return void (await (w as WindowClient).navigate(target)); } }
    await self.clients.openWindow(target);
  })());
});
