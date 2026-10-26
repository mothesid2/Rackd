import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { platform, type PushSupport } from '@rackd/platform';

export { buildManifest, type ManifestInput } from './manifest';
export { CACHE_NAMES, classify, isCacheable, isDeniedUrl, STALE_HEADER } from './cachePolicy';
export { clearAllCaches } from '@rackd/platform';

// ---------------------------------------------------------------- busy tracking
// An update must never reload the page in the middle of something the user is doing (saving an item, completing a pickup).
let busyCount = 0;
const busyListeners = new Set<() => void>();
export const markBusy = () => { busyCount++; busyListeners.forEach((f) => f()); };
export const markIdle = () => { busyCount = Math.max(0, busyCount - 1); busyListeners.forEach((f) => f()); };
export async function withBusy<T>(fn: () => Promise<T>): Promise<T> { markBusy(); try { return await fn(); } finally { markIdle(); } }
const useBusy = () => useSyncExternalStore((cb) => { busyListeners.add(cb); return () => { busyListeners.delete(cb); }; }, () => busyCount > 0, () => false);

// ---------------------------------------------------------------- styles (inline: usable from Tailwind and non-Tailwind hosts)
const base: CSSProperties = { font: '600 14px/1.4 system-ui, sans-serif', color: '#f1efec' };
const bar: CSSProperties = { ...base, position: 'fixed', left: 12, right: 12, zIndex: 2147483000, borderRadius: 12, padding: '12px 14px', background: '#232529', border: '1px solid rgba(241,239,236,.25)', boxShadow: '0 8px 30px rgba(0,0,0,.5)', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' };
const btn: CSSProperties = { ...base, minHeight: 44, minWidth: 44, padding: '8px 16px', borderRadius: 10, border: 0, background: '#b01d2e', color: '#fff', cursor: 'pointer' };
const ghost: CSSProperties = { ...btn, background: 'transparent', border: '1px solid rgba(241,239,236,.3)' };

// ---------------------------------------------------------------- service worker + update toast
export function registerServiceWorker(url = '/sw.js', scope = '/'): void { void platform().serviceWorker.register(url, scope); }

/** "New version available, reload". `autoApplyAfterIdleMs` (board mode) reloads by itself after that long with no interaction. */
export function UpdateToast({ autoApplyAfterIdleMs }: { autoApplyAfterIdleMs?: number }) {
  const [ready, setReady] = useState(false);
  const busy = useBusy();
  const last = useRef(Date.now());
  useEffect(() => platform().serviceWorker.onUpdateReady(() => setReady(true)), []);
  useEffect(() => {
    if (!ready || !autoApplyAfterIdleMs) return;
    const touch = () => { last.current = Date.now(); };
    const evs = ['pointerdown', 'keydown', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const t = window.setInterval(() => { if (!busyCount && Date.now() - last.current >= autoApplyAfterIdleMs) platform().serviceWorker.applyUpdate(); }, 5000);
    last.current = Date.now();
    return () => { evs.forEach((e) => window.removeEventListener(e, touch)); clearInterval(t); };
  }, [ready, autoApplyAfterIdleMs]);
  if (!ready) return null;
  return (
    <div role="status" aria-live="polite" style={{ ...bar, bottom: 12 }}>
      <span style={{ flex: 1 }}>New version available, reload{busy ? ' (finish what you are doing first)' : ''}</span>
      <button type="button" style={{ ...btn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => platform().serviceWorker.applyUpdate()}>Reload</button>
      <button type="button" style={ghost} onClick={() => setReady(false)}>Later</button>
    </div>
  );
}

// ---------------------------------------------------------------- offline
export function useOnline(): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => { setOn(platform().network.online()); return platform().network.onChange(setOn); }, []);
  return on;
}

/** Persistent while offline. Writes are blocked in v1: use `useOnline()` to disable buttons and show `OFFLINE_WRITE_MESSAGE`. */
export const OFFLINE_WRITE_MESSAGE = 'You are offline. Changes cannot be saved until you reconnect.';
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="alert" style={{ ...base, position: 'sticky', top: 0, zIndex: 2147482000, background: '#7a1722', color: '#fff', padding: '8px 14px', textAlign: 'center' }}>
      You are offline. You can look, but changes are blocked until you reconnect.
    </div>
  );
}

// ---------------------------------------------------------------- install
const KEY_VISITS = 'rackd.pwa.visits';
const KEY_DISMISS = 'rackd.pwa.install.dismissed';
const KEY_IOS = 'rackd.pwa.ios.sheet.seen';

/** Counts a visit once per page load (not per render); used to offer install from the second visit on. */
export function useVisitCount(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const s = platform().storage;
    const next = (Number(s.get(KEY_VISITS)) || 0) + 1;
    s.set(KEY_VISITS, String(next));
    setN(next);
  }, []);
  return n;
}

export function useInstall() {
  const p = platform().install;
  const [, force] = useState(0);
  useEffect(() => p.onChange(() => force((n) => n + 1)), [p]);
  return { standalone: p.isStandalone(), canPrompt: p.canPrompt(), iosSteps: p.needsIosInstructions(), prompt: () => p.prompt() };
}

/** Header-menu entry. Renders nothing when installed or when no install path exists. */
export function InstallMenuButton({ style }: { style?: CSSProperties }) {
  const i = useInstall();
  const [sheet, setSheet] = useState(false);
  if (i.standalone || (!i.canPrompt && !i.iosSteps)) return null;
  return (
    <>
      <button type="button" style={style ?? ghost} onClick={() => (i.canPrompt ? void i.prompt() : setSheet(true))}>Install app</button>
      {sheet && <IosInstallSheet onClose={() => setSheet(false)} />}
    </>
  );
}

/** After the second visit: a dismissible install offer (Chromium) or the one-time iOS sheet. */
export function InstallPromptBanner() {
  const visits = useVisitCount();
  const i = useInstall();
  const [gone, setGone] = useState(false);
  const dismissed = platform().storage.get(KEY_DISMISS) === '1';
  if (i.standalone || gone || dismissed || visits < 2) return null;
  if (i.iosSteps) return platform().storage.get(KEY_IOS) === '1' ? null : <IosInstallSheet onClose={() => setGone(true)} />;
  if (!i.canPrompt) return null;
  return (
    <div role="region" aria-label="Install app" style={{ ...bar, bottom: 12 }}>
      <span style={{ flex: 1 }}>Install the app for faster access.</span>
      <button type="button" style={btn} onClick={() => void i.prompt()}>Install app</button>
      <button type="button" style={ghost} onClick={() => { platform().storage.set(KEY_DISMISS, '1'); setGone(true); }}>Not now</button>
    </div>
  );
}

export function IosInstallSheet({ onClose }: { onClose: () => void }) {
  const close = () => { platform().storage.set(KEY_IOS, '1'); onClose(); };
  return (
    <div role="dialog" aria-modal="true" aria-label="Add to Home Screen" style={{ ...bar, bottom: 12, display: 'block' }}>
      <p style={{ margin: '0 0 8px', fontSize: 16 }}>Add this app to your Home Screen</p>
      <ol style={{ margin: '0 0 12px 18px', padding: 0, fontWeight: 500 }}>
        <li>Tap the <strong>Share</strong> button in Safari (the square with an arrow).</li>
        <li>Scroll and tap <strong>Add to Home Screen</strong>.</li>
        <li>Tap <strong>Add</strong>. Open the app from your Home Screen.</li>
      </ol>
      <button type="button" style={btn} onClick={close}>Got it</button>
    </div>
  );
}

// ---------------------------------------------------------------- push opt-in
export function pushExplanation(s: PushSupport): string | null {
  if (s.supported) return null;
  switch (s.reason) {
    case 'ios_needs_install': return 'On iPhone and iPad, notifications only work after you add this app to your Home Screen (Share, then Add to Home Screen). Open it from there, then turn notifications on.';
    case 'ios_too_old': return 'Notifications need iOS or iPadOS 16.4 or later. Update your device to use them.';
    case 'denied': return 'Notifications are blocked for this site. Allow them in your browser or device settings, then try again.';
    default: return 'This browser cannot receive notifications.';
  }
}

/**
 * Opt-in button + plain explanation. `save` stores the subscription server side (and is where the caller attaches its own auth).
 * Subscribing happens only inside the click handler (a user gesture).
 */
export function PushOptIn({ vapidPublicKey, why, label = 'Turn on notifications', save, remove, children }: {
  vapidPublicKey: string; why: string; label?: string;
  save: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) => Promise<void>;
  remove?: (endpoint: string) => Promise<void>;
  children?: ReactNode;
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'on' | 'error'>('idle');
  const [support, setSupport] = useState<PushSupport>({ supported: true });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setSupport(platform().push.support());
    void platform().push.current().then((c) => { if (c) setState('on'); });
  }, []);
  const turnOn = useCallback(async () => {
    setState('busy'); setErr(null);
    try { const sub = await platform().push.subscribe(vapidPublicKey); await save(sub); setState('on'); }
    catch (e) { setState('error'); setErr(e instanceof Error && e.message.startsWith('push_unsupported:denied') ? 'Notifications were not allowed.' : 'Could not turn on notifications. Try again.'); setSupport(platform().push.support()); }
  }, [save, vapidPublicKey]);
  const turnOff = useCallback(async () => {
    const cur = await platform().push.current();
    await platform().push.unsubscribe();
    if (cur && remove) { try { await remove(cur.endpoint); } catch { /* server cleans stale endpoints on 410 anyway */ } }
    setState('idle');
  }, [remove]);
  const explain = pushExplanation(support);
  return (
    <div>
      <p style={{ margin: '0 0 8px' }}>{why}</p>
      {explain ? <p role="note" style={{ margin: 0 }}>{explain}</p> : state === 'on'
        ? <button type="button" style={ghost} onClick={() => void turnOff()}>Turn off notifications</button>
        : <button type="button" style={btn} disabled={state === 'busy'} onClick={() => void turnOn()}>{state === 'busy' ? 'Working…' : label}</button>}
      {err && <p role="alert" style={{ color: '#ff9aa4' }}>{err}</p>}
      {children}
    </div>
  );
}
