# PWA: customer storefront and manage.r4ckd.net

Status: building. Date: 2026-10-26. Branch `feature/pwa`, cut from `feature/storefront-manager` (PR #4) because it extends
`manage/`, `packages/storefront-admin` and the notification outbox from that work.

## 1. What exists (verified)

- `storefront/`: Next 14 static export (`output: 'export'`) on Cloudflare Pages, Pages Functions in `storefront/functions`,
  `public/_headers` already carries a CSP (Stripe and Turnstile allowed everywhere), `public/_redirects`.
- `manage/`: esbuild-built static site (not Vite) that mounts `packages/storefront-admin` (React, Tailwind scoped under `.rsm-root`).
  Auth is `staff-login` (JWT in `sessionStorage`), idle lock re-asks the password.
- Realtime: `reservations` postgres_changes (manager) and `storefront_menu_version` counter (customer, sold-out in <5s).
- Notifications: `storefront_outbox` drained by `processOutbox` (email via Resend), kicked by `/api/storefront/kick` and a cron.
- Shared UI: `Skeleton`, `Tooltip`, toast host in `packages/storefront-admin/src/ui.tsx` and `storefront/components/ui`.

## 2. Decisions that differ from the request (and why)

1. **No `vite-plugin-pwa`.** Neither app uses Vite (Next export and an esbuild script). The plugin is a Vite plugin and would
   force a bundler migration of both apps. `vite-plugin-pwa` is a wrapper over **Workbox**; we use Workbox directly
   (`workbox-build` `injectManifest` after each app's normal build, plus `workbox-*` runtime modules in a hand-written service
   worker). Same precache manifest, same strategies, no bundler change. If an app moves to Vite later the shared SW source
   drops straight into the plugin's `injectManifest` mode.
2. **Board PIN lock is a device-local PIN** (PBKDF2 hash in `localStorage`, set on first use of `/board`) layered over the
   existing sign-in. `staff-login` has no PIN endpoint; adding one is out of scope. The password lock stays for `/`.
3. **Web push payload encryption is hand-written on WebCrypto** (RFC 8291 aes128gcm + RFC 8292 VAPID) because Pages Functions
   run on Workers where the `web-push` package's Node crypto path is unreliable. Covered by a round-trip test that decrypts
   with the subscriber side of the RFC.

## 3. Layout

```
packages/platform/      adapters: push, storage, haptics, share, wakeLock, install (web impls + interfaces)
packages/pwa/           manifest builder, icon generator, SW source + build, cache policy, update/install/offline UI
manage/                 + /board route, manifest, sw, _redirects (SPA), _headers
storefront/             + manifest, sw registration, install UX, customer "ready" push opt-in
supabase/migrations/098_push_subscriptions.sql (+ down, deploy, tests)
storefront/functions/_lib/webpush.ts, pushDispatch.ts, api/storefront/push-*.ts
docs/ipad-setup.md, native-wrapper.md, pwa-test-plan.md, pwa-deployment.md
lighthouserc.json + .github/workflows? (see 8)
```

## 4. Caching rules (enforced in code, tested)

- Precache: app shell (HTML shell, JS, CSS, icons, offline page).
- `GET /rest/v1/storefront_menu*`, `rpc/storefront_menu_v2`, `rpc/storefront_public_info`: stale-while-revalidate, 60 s max age,
  purged when a realtime event arrives (adapter message to the SW).
- `reservations`, `online_orders`: network-first, fallback to last snapshot stamped `x-rackd-stale: 1`; UI labels it "stale".
- Never cached (single `isCacheable(request, response)` predicate): any request with `Authorization`/`apikey` carrying a user
  token, `Set-Cookie` responses, `/auth/`, `/storage/v1/object/sign`, `token=` query, `stripe.com`, `/api/stripe`, `/checkout`,
  `/functions/v1/`, any `Cache-Control: no-store/private`. The menu GET is the only Supabase call using the anon key.
- Logout (and token expiry) calls `clearAllCaches()` and tells the SW to drop runtime caches.
- No offline writes: write actions are disabled with a clear message while `navigator.onLine` is false (adapter `online()`).

## 5. Update flow

SW installs with `skipWaiting` **off**. The page detects `waiting`, shows a toast "New version available, reload". The reload only
happens on the user's tap, never during an in-flight action (guard counter `busy()`), and in `/board` mode after 60 s without
interaction. Prompt-based, so no mid-action surprises.

## 6. Install UX

`beforeinstallprompt` captured by the install adapter; "Install app" in the header menu and offered after the second visit.
iOS Safari non-standalone: one-time dismissible sheet (Share, then Add to Home Screen). `display-mode: standalone` detection.
Dismissals in `localStorage` inside try/catch.

## 7. Push

- Table `push_subscriptions` (id, tenant_id, user_id, location_id, audience staff|customer, endpoint unique, p256dh, auth,
  user_agent, created_at, last_seen) with RLS (staff manage their own rows in their tenant, customers theirs; service role sends).
- Subscribe only on a tap, with a plain-language reason. iOS: only an installed PWA on 16.4+; otherwise the UI explains.
- Dispatch inside the outbox worker: staff audience -> push to the location's staff subscriptions, email fallback when there is
  no subscription or all sends fail; 404/410 deletes the subscription. Payload = `{ title, body: "Cora · 3 items", url: "/board" }`
  (first name + item count only). Customer "Ready for pickup" push is opt-in per customer.
- Env: `VAPID_PUBLIC_KEY` (also exposed to the client as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / manage config), `VAPID_PRIVATE_KEY`
  (server only), `VAPID_SUBJECT`, `PUSH_ENABLED` (default false).

## 8. Board mode, headers, deploy, quality

- `/board`: full screen landscape, >=56px targets, realtime + 15 s polling fallback, Wake Lock with re-acquire on
  `visibilitychange`, repeating alert until acknowledged (setting persisted), device PIN lock after idle, connection indicator.
- Headers: per-app `_headers` (CSP, HSTS, nosniff, Referrer-Policy, Permissions-Policy). Stripe.js allowed only on
  `/hardware/*`. SW served with `Cache-Control: no-cache`, scope `/`, path-limited by registration.
- Platform adapters are the only place browser APIs are touched; ESLint `no-restricted-properties`/`globals` enforces it.
- Lighthouse CI config with budgets (LCP < 2.5 s, perf >= 0.9 storefront). Docs for iPad, native wrapper, test plan, Cloudflare steps.

## 9. Out of scope

Native projects, store submissions, offline writes, background sync, periodic sync.
