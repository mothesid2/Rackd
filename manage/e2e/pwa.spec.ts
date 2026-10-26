import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const FAKE_JWT = `${b64({ alg: 'HS256' })}.${b64({ tenant_id: 'T1', employee_uid: 'E1', kind: 'manager' })}.sig`;
const PERMS = { owner: false, admin: false, view: true, items_edit: true, orders_manage: true, settings_edit: false, reports_view: false, fees_view: false, manage_staff: false };
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockBackend(context: BrowserContext) {
  await context.route(/\.supabase\.co\//, (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.endsWith('/functions/v1/staff-login')) return route.fulfill(json({ token: FAKE_JWT, expires_at: new Date(Date.now() + 3600e3).toISOString(), name: 'Sam' }));
    if (u.pathname.endsWith('/rest/v1/locations')) return route.fulfill(json([{ id: 'L1', name: 'Main St' }]));
    if (u.pathname.endsWith('/rpc/sf_my_permissions')) return route.fulfill(json(PERMS));
    if (u.pathname.endsWith('/rest/v1/storefront_settings')) return route.fulfill(json({ location_id: 'L1', enabled: true, paused: false, inventory_mode: 'curated', pickup_hours: {} }));
    if (u.pathname.endsWith('/rpc/sf_ensure_settings')) return route.fulfill(json(null));
    if (u.pathname.endsWith('/rpc/sf_dashboard')) return route.fulfill(json({ enabled: true, paused: false, today: 0, pending: 0, sold_out: 0, orders_7d: 0, sales_7d: 0, fees_7d: 0, no_show_rate_30d: 0 }));
    if (u.pathname.endsWith('/rest/v1/reservations')) {
      return route.fulfill(json([{ id: 'r1', code: 'K7Q2', location_id: 'L1', customer_name: 'Cora', status: 'new', subtotal: 10, fee_amount: 0.5, total: 10.5, payment_mode: 'pay_at_pickup', payment_status: 'unpaid', id_checked_at_pickup: false, created_at: new Date().toISOString(), hold_expires_at: new Date(Date.now() + 3600e3).toISOString(), reservation_items: [] }]));
    }
    return route.fulfill(json([]));
  });
}

async function activeAndControlled(page: Page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15_000 }).catch(async () => { await page.reload(); });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

const dumpCaches = (page: Page) => page.evaluate(async () => {
  const out: { cache: string; url: string; reqHeaders: string[] }[] = [];
  for (const name of await caches.keys()) {
    const c = await caches.open(name);
    for (const r of await c.keys()) out.push({ cache: name, url: r.url, reqHeaders: [...r.headers.keys()] });
  }
  return out;
});

test('is installable: manifest, icons, service worker, precached shell and offline page', async ({ page, request }) => {
  await page.goto('/');
  await activeAndControlled(page);
  const man = await (await request.get('/manifest.webmanifest')).json();
  expect(man).toMatchObject({ display: 'standalone', start_url: '/', scope: '/' });
  expect(man.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`)).toEqual(['192x192:any', '512x512:any', '512x512:maskable']);
  expect(man.shortcuts.map((s: { name: string }) => s.name)).toEqual(['Orders', 'Sold-out toggles']);
  for (const i of man.icons) expect((await request.get(i.src)).ok()).toBe(true);
  expect((await request.get('/icons/apple-touch-icon.png')).ok()).toBe(true);
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('link[rel=apple-touch-icon]')).toHaveCount(1);
  const urls = (await dumpCaches(page)).map((e) => new URL(e.url).pathname);
  expect(urls).toEqual(expect.arrayContaining(['/offline/index.html', '/app.js', '/index.html']));
  expect(urls).toContain('/config.js');                        // public runtime config (URLs + anon key) so the shell boots offline
});

test('offline: unknown pages show the fallback page (never blank) and the app shell shows an offline banner', async ({ page, context }) => {
  await page.goto('/');
  await activeAndControlled(page);
  await context.setOffline(true);
  await page.goto('/nope/');                                   // not an app route and not precached
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
  await page.goto('/board/');                                  // an app route: the SPA shell, with the offline banner
  await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await page.goto('/');                                        // and the precached shell itself
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await context.setOffline(false);
});

test('Cache Storage never holds auth, payment, signed-URL or token responses, and sign out empties the runtime caches', async ({ page, context }) => {
  await mockBackend(context);
  await page.goto('/');
  await activeAndControlled(page);
  await page.getByLabel('Business key').fill('RACKD-TEST-KEY');
  await page.getByLabel('Email or username').fill('sam');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('tab', { name: 'Orders' }).click();
  await expect(page.getByText('K7Q2')).toBeVisible();

  // Provoke every kind of request the policy must refuse, from the page, with a user token attached.
  await page.evaluate(async () => {
    const h = { Authorization: 'Bearer user.jwt.token' };
    const base = 'https://x.supabase.co';
    await Promise.allSettled([
      fetch(`${base}/auth/v1/token?grant_type=password`, { headers: h }), fetch(`${base}/storage/v1/object/sign/docs/a.pdf?token=abc`, { headers: h }),
      fetch(`${base}/functions/v1/staff-login`, { headers: h }), fetch('https://api.stripe.com/v1/payment_intents', { headers: h }),
      fetch('/api/stripe/webhook', { headers: h }), fetch('/checkout/?token=zzz', { headers: h }),
    ]);
  });
  await page.waitForTimeout(500);

  const entries = await dumpCaches(page);
  const deny = /\/auth\/v1\/|\/storage\/v1\/object\/sign\/|\/functions\/v1\/|stripe|\/checkout|token=|apikey=|signature=/i;
  expect(entries.filter((e) => deny.test(e.url))).toEqual([]);
  expect(entries.flatMap((e) => e.reqHeaders).filter((h) => /^(authorization|apikey|cookie)$/i.test(h))).toEqual([]);
  expect(entries.some((e) => e.cache === 'rackd-snapshots-v1' && e.url.includes('/rest/v1/reservations'))).toBe(true);   // the order snapshot exists...

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect.poll(async () => (await dumpCaches(page)).filter((e) => !/precache/i.test(e.cache)).length).toBe(0);      // ...and is gone after sign out
  const left = await dumpCaches(page);
  expect(left.every((e) => /precache/i.test(e.cache))).toBe(true);
  expect(left.every((e) => new URL(e.url).origin === 'http://localhost:3112')).toBe(true);        // only public, same-origin shell files remain
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test('order board: wake lock held, PIN lock, big targets, alert until silenced', async ({ page, context }) => {
  await mockBackend(context);
  await page.addInitScript(() => {
    (window as unknown as { __locks: number }).__locks = 0;
    const sentinel = () => ({ addEventListener() {}, release: async () => undefined });
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { (window as unknown as { __locks: number }).__locks++; return sentinel(); } }, configurable: true });
  });
  await page.goto('/');
  await page.getByLabel('Business key').fill('RACKD-TEST-KEY');
  await page.getByLabel('Email or username').fill('sam');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Order board' }).click();
  await expect(page).toHaveURL(/\/board\/$/);

  await page.getByLabel('Choose a board PIN (4 to 8 digits)').fill('2468');
  await page.getByLabel('Repeat the PIN').fill('2468');
  await page.getByRole('button', { name: 'Start board' }).click();

  await expect(page.getByRole('article', { name: 'Order K7Q2' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: '1 new order' })).toBeVisible();     // alerting until acknowledged
  await expect(page.getByRole('status', { name: /Connection: (Live|Reconnecting)/ })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __locks: number }).__locks)).toBeGreaterThan(0);

  for (const name of ['Accept', 'Ready', 'Cancel']) {                                         // >= 56px tap targets
    const box = await page.getByRole('article', { name: 'Order K7Q2' }).getByRole('button', { name }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(56);
    expect(box!.width).toBeGreaterThanOrEqual(56);
  }
  await page.getByRole('button', { name: 'Silence' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '1 new order' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Lock' }).click();                                   // device PIN lock
  const lock = page.getByRole('dialog', { name: 'Board locked' });
  await expect(lock).toBeVisible();
  for (const d of ['1', '1', '1', '1']) await lock.getByRole('button', { name: d, exact: true }).click();
  await expect(lock).toBeVisible();                                                           // wrong PIN stays locked
  await lock.getByRole('button', { name: 'Clear' }).click();
  for (const d of ['2', '4', '6', '8']) await lock.getByRole('button', { name: d, exact: true }).click();
  await expect(lock).toHaveCount(0);
});
