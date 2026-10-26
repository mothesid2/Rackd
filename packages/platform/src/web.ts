/* Web implementations. This file is the single allowed home of the restricted browser APIs (see eslint config). */
import type {
  HapticsAdapter, InstallAdapter, NetworkAdapter, Platform, PushAdapter, PushSubscriptionJson, PushSupport, ServiceWorkerAdapter,
  ShareAdapter, StorageAdapter, WakeLockAdapter,
} from './types';

const isBrowser = () => typeof window !== 'undefined' && typeof navigator !== 'undefined';

function iosInfo(): { ios: boolean; version: number | null } {
  if (!isBrowser()) return { ios: false, version: null };
  const ua = navigator.userAgent;
  const ipadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const ios = /iPhone|iPad|iPod/.test(ua) || ipadOs;
  const m = /OS (\d+)[_.](\d+)/.exec(ua);
  return { ios, version: m ? Number(m[1]) + Number(m[2]) / 100 : null };
}

export const standalone = (): boolean => {
  if (!isBrowser()) return false;
  try { if (window.matchMedia('(display-mode: standalone)').matches) return true; } catch { /* ignore */ }
  return (navigator as unknown as { standalone?: boolean }).standalone === true;
};

export const storage: StorageAdapter = {
  get(key) { try { return window.localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { window.localStorage.setItem(key, value); } catch { /* blocked */ } },
  remove(key) { try { window.localStorage.removeItem(key); } catch { /* blocked */ } },
};

export const haptics: HapticsAdapter = {
  tap: () => { try { navigator.vibrate?.(10); } catch { /* unsupported (iOS) */ } },
  success: () => { try { navigator.vibrate?.([15, 40, 15]); } catch { /* unsupported */ } },
  warning: () => { try { navigator.vibrate?.([60, 40, 60]); } catch { /* unsupported */ } },
};

export const share: ShareAdapter = {
  canShare: () => isBrowser() && typeof navigator.share === 'function',
  async share(data) {
    if (!share.canShare()) return false;
    try { await navigator.share(data); return true; } catch { return false; }          // AbortError = user closed the sheet
  },
};

export const network: NetworkAdapter = {
  online: () => (isBrowser() ? navigator.onLine : true),
  onChange(cb) {
    if (!isBrowser()) return () => undefined;
    const up = () => cb(true); const down = () => cb(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  },
};

// ---------------------------------------------------------------- wake lock
let sentinel: WakeLockSentinel | null = null;
let wantLock = false;
let visHooked = false;
async function request(): Promise<void> {
  try { sentinel = await navigator.wakeLock.request('screen'); sentinel.addEventListener('release', () => { sentinel = null; }); }
  catch { sentinel = null; }                                                           // battery saver, no gesture, etc.
}
export const wakeLock: WakeLockAdapter = {
  supported: () => isBrowser() && 'wakeLock' in navigator,
  async acquire() {
    if (!wakeLock.supported()) return;
    wantLock = true;
    if (!visHooked) {
      visHooked = true;
      // The browser drops the lock whenever the tab is hidden; take it again when the page comes back.
      document.addEventListener('visibilitychange', () => { if (wantLock && document.visibilityState === 'visible' && !sentinel) void request(); });
    }
    if (!sentinel) await request();
  },
  async release() { wantLock = false; try { await sentinel?.release(); } catch { /* ignore */ } sentinel = null; },
  active: () => sentinel !== null,
};

// ---------------------------------------------------------------- install
interface BeforeInstallPromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let deferred: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();
if (isBrowser()) {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as BeforeInstallPromptEvent; installListeners.forEach((f) => f()); });
  window.addEventListener('appinstalled', () => { deferred = null; installListeners.forEach((f) => f()); });
}
export const install: InstallAdapter = {
  isStandalone: standalone,
  platform() {
    if (!isBrowser()) return 'other';
    if (iosInfo().ios) return 'ios';
    if (/Android/i.test(navigator.userAgent)) return 'android';
    return /Windows|Macintosh|Linux/.test(navigator.userAgent) ? 'desktop' : 'other';
  },
  canPrompt: () => deferred !== null && !standalone(),
  async prompt() {
    if (!deferred) return 'unavailable';
    const ev = deferred; deferred = null;
    await ev.prompt();
    const { outcome } = await ev.userChoice;
    installListeners.forEach((f) => f());
    return outcome;
  },
  needsIosInstructions() {
    if (!isBrowser() || standalone() || !iosInfo().ios) return false;
    // Add to Home Screen exists only in Safari; other iOS browsers (Chrome, Firefox) embed WebKit without it, except iOS 16.4+ share sheet.
    return /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
  },
  onChange(cb) { installListeners.add(cb); return () => { installListeners.delete(cb); }; },
};

// ---------------------------------------------------------------- service worker
const updateListeners = new Set<() => void>();
let waiting: ServiceWorker | null = null;
function watch(reg: ServiceWorkerRegistration): void {
  const found = (w: ServiceWorker | null) => {
    if (!w) return;
    const check = () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { waiting = w; updateListeners.forEach((f) => f()); } };
    w.addEventListener('statechange', check); check();
  };
  found(reg.waiting); found(reg.installing);
  reg.addEventListener('updatefound', () => found(reg.installing));
}
export const serviceWorker: ServiceWorkerAdapter = {
  supported: () => isBrowser() && 'serviceWorker' in navigator,
  async register(url, scope) {
    if (!serviceWorker.supported()) return;
    try {
      const reg = await navigator.serviceWorker.register(url, { scope });
      watch(reg);
      setInterval(() => { void reg.update().catch(() => undefined); }, 30 * 60 * 1000);
    } catch { /* registration can fail on http or in private modes; the app works without it */ }
  },
  onUpdateReady(cb) { updateListeners.add(cb); if (waiting) cb(); return () => { updateListeners.delete(cb); }; },
  applyUpdate() {
    if (!waiting) { window.location.reload(); return; }
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
    waiting.postMessage({ type: 'SKIP_WAITING' });
  },
  post(message) { try { navigator.serviceWorker.controller?.postMessage(message); } catch { /* no controller yet */ } },
};

// ---------------------------------------------------------------- push
function urlB64ToBytes(b64: string): Uint8Array {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function toJson(sub: PushSubscription): PushSubscriptionJson {
  const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!j.endpoint || !j.keys?.p256dh || !j.keys.auth) throw new Error('push_subscription_incomplete');
  return { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } };
}
export const push: PushAdapter = {
  support(): PushSupport {
    if (!isBrowser()) return { supported: false, reason: 'no_service_worker' };
    const { ios, version } = iosInfo();
    // iOS only delivers web push to an installed (Home Screen) app on iOS/iPadOS 16.4 or later.
    if (ios && version !== null && version < 16.04) return { supported: false, reason: 'ios_too_old' };
    if (ios && !standalone()) return { supported: false, reason: 'ios_needs_install' };
    if (!('serviceWorker' in navigator)) return { supported: false, reason: 'no_service_worker' };
    if (!('PushManager' in window)) return { supported: false, reason: 'no_push_manager' };
    if (!('Notification' in window)) return { supported: false, reason: 'no_notification' };
    if (Notification.permission === 'denied') return { supported: false, reason: 'denied' };
    return { supported: true };
  },
  async subscribe(vapidPublicKey) {
    const s = push.support();
    if (!s.supported) throw new Error(`push_unsupported:${s.reason}`);
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('push_unsupported:denied');
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    const sub = existing ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(vapidPublicKey) as BufferSource });
    return toJson(sub);
  },
  async current() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      return sub ? toJson(sub) : null;
    } catch { return null; }
  },
  async unsubscribe() {
    try { const reg = await navigator.serviceWorker.ready; await (await reg.pushManager.getSubscription())?.unsubscribe(); } catch { /* ignore */ }
  },
};

// ---------------------------------------------------------------- caches (logout hygiene)
/**
 * Logout / token expiry: deletes every cache except the Workbox precache, which holds only the public app shell (static files
 * identical for every visitor), so the app still opens offline after signing out. Also tells the worker to drop its runtime caches.
 */
export async function clearAllCaches(): Promise<void> {
  try { serviceWorker.post({ type: 'CLEAR_ALL' }); } catch { /* ignore */ }
  try { if (typeof caches !== 'undefined') await Promise.all((await caches.keys()).filter((k) => !/precache/i.test(k)).map((k) => caches.delete(k))); } catch { /* ignore */ }
}

export const webPlatform: Platform = { push, storage, haptics, share, wakeLock, install, serviceWorker, network };
