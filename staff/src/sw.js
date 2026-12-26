// Service worker for the browser version: keeps the app itself available offline and shows web push. It never stores answers from
// the server; the app keeps those itself and deletes them at sign-out. build.mjs fills in the file list and the version.
const CACHE = 'rackd-staff-__VERSION__', FILES = __FILES__;
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('rackd-staff-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname === '/config.js' && navigator.onLine) return;
  if (e.request.mode === 'navigate' && !/\.\w+$/.test(u.pathname)) { e.respondWith(fetch(e.request).catch(() => caches.match('/index.html'))); return; }
  e.respondWith(caches.match(u.pathname).then((hit) => hit || fetch(e.request)));
});
self.addEventListener('push', (e) => {
  let p = {}; try { p = e.data.json(); } catch { /* empty push */ }
  e.waitUntil(self.registration.showNotification(p.title || 'Rackd Staff', { body: p.body || 'You have a new message.', tag: p.tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: p.url || '/inbox' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = e.notification.data.url;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((w) => { if (w[0]) { w[0].postMessage({ open: url }); return w[0].focus(); } return self.clients.openWindow(url); }));
});
