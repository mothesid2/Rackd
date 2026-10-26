import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { platform } from '@rackd/platform';
import { OfflineBanner, UpdateToast, useOnline, withBusy } from '@rackd/pwa';
import { AlertLoop, beep } from './alerts';
import { messageFor, type StorefrontApi } from './api';
import { CancelDialog, IdCheck } from './Orders';
import { checkPin, hasPin, setPin, validPin } from './pin';
import type { LocationRef, Reservation } from './types';
import { ToastHost, useToast } from './ui';
import { holdLabel, money, shortName } from './util';

// iPad order board: landscape, big targets (>= 56px), high contrast, awake, loud until acknowledged.
// Styles are inline so the board does not depend on the Tailwind build of the host page.
const C = { bg: '#000', panel: '#14161a', line: '#4a4f57', ink: '#fff', mute: '#c3c7cd', red: '#ff4d5e', green: '#3ddc84', amber: '#ffc933' };
const btn = (bg: string, fg = '#000'): React.CSSProperties => ({ minHeight: 64, minWidth: 64, padding: '0 22px', borderRadius: 14, border: `2px solid ${bg}`, background: bg, color: fg, font: '800 20px system-ui, sans-serif', cursor: 'pointer' });
const ghost: React.CSSProperties = { ...btn('transparent', C.ink), border: `2px solid ${C.line}` };

const POLL_MS = 15_000;
const store = {
  get: (k: string, d: string) => platform().storage.get(`rackd.board.${k}`) ?? d,
  set: (k: string, v: string) => platform().storage.set(`rackd.board.${k}`, v),
};

type Conn = 'live' | 'degraded' | 'offline';

export function Board({ api, locations, initialLocation, onLeave }: { api: StorefrontApi; locations: LocationRef[]; initialLocation?: string; onLeave?: () => void }) {
  return <ToastHost><BoardInner api={api} locations={locations} initialLocation={initialLocation} onLeave={onLeave} /></ToastHost>;
}

function BoardInner({ api, locations, initialLocation, onLeave }: { api: StorefrontApi; locations: LocationRef[]; initialLocation?: string; onLeave?: () => void }) {
  const toast = useToast();
  const online = useOnline();
  const [loc, setLoc] = useState(initialLocation && locations.some((l) => l.id === initialLocation) ? initialLocation : locations[0]?.id ?? '');
  const [started, setStarted] = useState(false);
  const [locked, setLocked] = useState(false);
  const [list, setList] = useState<Reservation[]>([]);
  const [lastOk, setLastOk] = useState(0);
  const [failing, setFailing] = useState(false);
  const [acked, setAcked] = useState<Set<string>>(new Set());
  const [sound, setSound] = useState(store.get('sound', '1') === '1');
  const [repeat, setRepeat] = useState(store.get('repeat', '1') === '1');
  const [idleMin, setIdleMin] = useState(Number(store.get('idleMin', '5')) || 5);
  const [menu, setMenu] = useState(false);
  const [idFor, setIdFor] = useState<Reservation | null>(null);
  const [cancelFor, setCancelFor] = useState<Reservation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, tick] = useState(0);
  const audio = useRef<AudioContext | null>(null);
  const loopRef = useRef<AlertLoop | null>(null);
  const soundRef = useRef(sound); soundRef.current = sound;

  const load = useCallback(async () => {
    try { const r = await api.reservations(loc); setList(r); setLastOk(Date.now()); setFailing(false); }
    catch { setFailing(true); }
  }, [api, loc]);

  // Realtime plus a 15 s poll. Polling alone is enough to keep the board correct if the socket drops.
  useEffect(() => {
    if (!started) return;
    void load();
    const off = api.subscribeReservations(loc, () => void load());
    const t = setInterval(() => void load(), POLL_MS);
    const c = setInterval(() => tick((n) => n + 1), 10_000);
    return () => { off(); clearInterval(t); clearInterval(c); };
  }, [api, loc, started, load]);

  // Keep the screen awake while the board is running (re-acquired by the adapter after the app returns to the foreground).
  useEffect(() => {
    if (!started) return;
    void platform().wakeLock.acquire();
    return () => { void platform().wakeLock.release(); };
  }, [started]);

  // Idle PIN lock.
  useEffect(() => {
    if (!started || locked) return;
    let t = window.setTimeout(() => setLocked(true), idleMin * 60_000);
    const reset = () => { clearTimeout(t); t = window.setTimeout(() => setLocked(true), idleMin * 60_000); };
    const evs = ['pointerdown', 'keydown', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => { clearTimeout(t); evs.forEach((e) => window.removeEventListener(e, reset)); };
  }, [started, locked, idleMin]);

  const fresh = useMemo(() => list.filter((r) => r.status === 'new'), [list]);
  const unacked = fresh.filter((r) => !acked.has(r.id));

  // Alert: sound (optionally repeating) and a flashing banner while any new order is unacknowledged.
  useEffect(() => {
    if (!loopRef.current) loopRef.current = new AlertLoop(() => { if (soundRef.current) { beep(audio.current); platform().haptics.warning(); } }, 4000);
    const loop = loopRef.current;
    if (started && unacked.length > 0) { if (repeat) loop.start(); else if (!loop.running) { loop.start(); loop.stop(); } } else loop.stop();
    return () => undefined;
  }, [started, unacked.length, repeat]);
  useEffect(() => () => loopRef.current?.stop(), []);

  const conn: Conn = !online ? 'offline' : failing || Date.now() - lastOk > 45_000 ? 'degraded' : 'live';

  const act = async (r: Reservation, fn: () => Promise<void>, ok?: string) => {
    if (!online) { toast('You are offline. Reconnect to change orders.', 'error'); return; }
    setBusy(r.id);
    try { await withBusy(fn); if (ok) toast(ok); setAcked((s) => new Set(s).add(r.id)); await load(); }
    catch (e) { toast(messageFor(e), 'error'); await load(); }
    finally { setBusy(null); }
  };

  const start = () => {
    try { audio.current = audio.current ?? new AudioContext(); void audio.current.resume(); beep(audio.current); } catch { toast('This device cannot play sound; the flashing banner still works.', 'error'); }
    setStarted(true);
  };

  if (!started) return <StartScreen locations={locations} loc={loc} setLoc={setLoc} idleMin={idleMin} setIdleMin={(n) => { setIdleMin(n); store.set('idleMin', String(n)); }} onStart={start} onLeave={onLeave} />;

  const ready = list.filter((r) => r.status === 'ready');
  const col = (title: string, rows: Reservation[], color: string) => (
    <section aria-label={title} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <h2 style={{ margin: 0, font: '800 26px system-ui, sans-serif', color, display: 'flex', gap: 10, alignItems: 'center' }}>{title}<span style={{ background: color, color: '#000', borderRadius: 999, padding: '0 12px', font: '800 22px system-ui' }}>{rows.length}</span></h2>
      {rows.length === 0 && <div style={{ border: `2px dashed ${C.line}`, borderRadius: 16, padding: 28, color: C.mute, font: '600 20px system-ui', textAlign: 'center' }}>Nothing here</div>}
      {rows.map((r) => <BigCard key={r.id} r={r} busy={busy === r.id} unacked={!acked.has(r.id) && r.status === 'new'}
        onAccept={() => act(r, () => api.confirm(r.id))}
        onReady={() => act(r, () => api.markReady(r.id), 'Marked ready. Customer notified.')}
        onPickup={() => (r.id_checked_at_pickup ? act(r, () => api.pickup(r.id, true), 'Picked up.') : setIdFor(r))}
        onCancel={() => setCancelFor(r)} />)}
    </section>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: C.bg, color: C.ink, font: '600 18px system-ui, sans-serif', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <OfflineBanner />
      <header style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 18px', borderBottom: `2px solid ${C.line}` }}>
        <strong style={{ font: '800 26px system-ui', flex: 1 }}>{locations.find((l) => l.id === loc)?.name ?? 'Orders'}</strong>
        <ConnPill conn={conn} />
        <button type="button" style={ghost} onClick={() => setMenu((m) => !m)} aria-expanded={menu}>Settings</button>
        <button type="button" style={ghost} onClick={() => setLocked(true)}>Lock</button>
      </header>
      {unacked.length > 0 && (
        <div role="alert" style={{ background: C.red, color: '#fff', padding: '14px 18px', display: 'flex', gap: 16, alignItems: 'center', animation: 'rsm-board-flash 1s steps(2) infinite' }}>
          <strong style={{ font: '900 28px system-ui', flex: 1 }}>{unacked.length} new order{unacked.length === 1 ? '' : 's'}</strong>
          <button type="button" style={btn('#fff', '#000')} onClick={() => setAcked((s) => new Set([...s, ...fresh.map((r) => r.id)]))}>Silence</button>
        </div>
      )}
      <style>{'@keyframes rsm-board-flash{0%{opacity:1}50%{opacity:.78}}@media (prefers-reduced-motion:reduce){[role=alert]{animation:none!important}}'}</style>
      {menu && (
        <div role="dialog" aria-label="Board settings" style={{ background: C.panel, borderBottom: `2px solid ${C.line}`, padding: 18, display: 'flex', gap: 22, flexWrap: 'wrap', alignItems: 'center' }}>
          <Toggle label="Alert sound" on={sound} set={(v) => { setSound(v); store.set('sound', v ? '1' : '0'); }} />
          <Toggle label="Repeat until silenced" on={repeat} set={(v) => { setRepeat(v); store.set('repeat', v ? '1' : '0'); }} />
          <label style={{ display: 'flex', gap: 10, alignItems: 'center' }}>Lock after
            <select value={idleMin} onChange={(e) => { const n = Number(e.target.value); setIdleMin(n); store.set('idleMin', String(n)); }} style={{ minHeight: 56, fontSize: 18, padding: '0 10px', borderRadius: 10 }}>
              {[1, 2, 5, 10, 30].map((m) => <option key={m} value={m}>{m} min idle</option>)}</select></label>
          {locations.length > 1 && <label style={{ display: 'flex', gap: 10, alignItems: 'center' }}>Location
            <select value={loc} onChange={(e) => setLoc(e.target.value)} style={{ minHeight: 56, fontSize: 18, padding: '0 10px', borderRadius: 10 }}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
          <button type="button" style={ghost} onClick={() => { beep(audio.current); }}>Test sound</button>
          {onLeave && <button type="button" style={ghost} onClick={onLeave}>Exit board</button>}
        </div>
      )}
      <main style={{ flex: 1, overflow: 'auto', padding: 18, display: 'flex', gap: 18, alignItems: 'flex-start' }}>
        {col('New', fresh.concat(list.filter((r) => r.status === 'confirmed')), C.amber)}
        {col('Ready', ready, C.green)}
      </main>
      <UpdateToast autoApplyAfterIdleMs={60_000} />
      {idFor && <IdCheck r={idFor} onClose={() => setIdFor(null)} onConfirm={async () => { const r = idFor; setIdFor(null); await act(r, () => api.pickup(r.id, true), 'Picked up.'); }} />}
      {cancelFor && <CancelDialog r={cancelFor} onClose={() => setCancelFor(null)} onConfirm={async (reason) => { const r = cancelFor; setCancelFor(null); await act(r, () => api.cancel(r.id, reason), 'Order cancelled.'); }} />}
      {locked && <PinLock onUnlock={() => setLocked(false)} />}
    </div>
  );
}

function ConnPill({ conn }: { conn: Conn }) {
  const m = { live: ['Live', C.green, '●'], degraded: ['Reconnecting', C.amber, '◐'], offline: ['Offline', C.red, '○'] }[conn];
  return <span role="status" aria-label={`Connection: ${m[0]}`} style={{ border: `2px solid ${m[1]}`, color: m[1], borderRadius: 999, padding: '8px 16px', font: '800 18px system-ui' }}><span aria-hidden="true">{m[2]} </span>{m[0]}</span>;
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return <label style={{ display: 'flex', gap: 12, alignItems: 'center', minHeight: 56 }}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} style={{ width: 32, height: 32 }} />{label}</label>;
}

function BigCard({ r, busy, unacked, onAccept, onReady, onPickup, onCancel }: { r: Reservation; busy: boolean; unacked: boolean; onAccept: () => void; onReady: () => void; onPickup: () => void; onCancel: () => void }) {
  const hold = holdLabel(r.hold_expires_at);
  const lines = r.reservation_items.filter((l) => !l.is_removed);
  return (
    <article aria-label={`Order ${r.code}`} style={{ background: C.panel, border: `3px solid ${unacked ? C.red : hold.overdue ? C.amber : C.line}`, borderRadius: 18, padding: 18, display: 'grid', gap: 12 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <span style={{ font: '900 36px system-ui', letterSpacing: 1 }}>{r.code}</span>
        <span style={{ font: '800 20px system-ui', color: hold.urgent ? C.red : C.mute }}>{hold.text}</span>
      </header>
      <div style={{ font: '700 22px system-ui' }}>{shortName(r.customer_name)}</div>
      <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 4, font: '600 22px system-ui' }}>
        {lines.map((l) => <li key={l.id}>{l.qty} × {l.name}</li>)}
      </ul>
      {r.payment_mode === 'pay_at_pickup' && <div style={{ background: '#fff', color: '#000', borderRadius: 12, padding: '12px 16px', font: '900 26px system-ui', textAlign: 'center' }}>{r.payment_status === 'paid_at_register' ? 'Paid at register' : `Collect at register: ${money(r.total)}`}</div>}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {r.status === 'new' && <button type="button" style={btn(C.amber)} disabled={busy} onClick={onAccept}>Accept</button>}
        {(r.status === 'new' || r.status === 'confirmed') && <button type="button" style={btn(C.green)} disabled={busy} onClick={onReady}>Ready</button>}
        {r.status === 'ready' && <button type="button" style={btn(C.green)} disabled={busy} onClick={onPickup}>Picked up</button>}
        <button type="button" style={ghost} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </article>
  );
}

function StartScreen({ locations, loc, setLoc, idleMin, setIdleMin, onStart, onLeave }: {
  locations: LocationRef[]; loc: string; setLoc: (s: string) => void; idleMin: number; setIdleMin: (n: number) => void; onStart: () => void; onLeave?: () => void;
}) {
  const [pin, setPinText] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const need = !hasPin();
  const go = async () => {
    if (need) {
      if (!validPin(pin)) return setErr('Choose a PIN of 4 to 8 digits.');
      if (pin !== pin2) return setErr('The two PINs do not match.');
      await setPin(pin);
    }
    onStart();
  };
  const field: React.CSSProperties = { minHeight: 64, fontSize: 24, padding: '0 14px', borderRadius: 12, width: '100%', boxSizing: 'border-box' };
  return (
    <main style={{ position: 'fixed', inset: 0, background: C.bg, color: C.ink, display: 'grid', placeItems: 'center', font: '600 20px system-ui' }}>
      <div style={{ width: 'min(34rem, 92vw)', display: 'grid', gap: 18 }}>
        <h1 style={{ margin: 0, font: '900 40px system-ui' }}>Order board</h1>
        <p style={{ margin: 0, color: C.mute }}>Keeps this screen awake and plays an alert for every new order until you silence it. Tap Start to allow sound.</p>
        {locations.length > 1 && <label>Location<select value={loc} onChange={(e) => setLoc(e.target.value)} style={field}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
        <label>Lock the board after<select value={idleMin} onChange={(e) => setIdleMin(Number(e.target.value))} style={field}>{[1, 2, 5, 10, 30].map((m) => <option key={m} value={m}>{m} minutes without touch</option>)}</select></label>
        {need && <>
          <label>Choose a board PIN (4 to 8 digits)<input inputMode="numeric" type="password" autoComplete="off" value={pin} onChange={(e) => setPinText(e.target.value.replace(/\D/g, ''))} style={field} /></label>
          <label>Repeat the PIN<input inputMode="numeric" type="password" autoComplete="off" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} style={field} /></label>
        </>}
        {err && <div role="alert" style={{ color: C.red }}>{err}</div>}
        <button type="button" style={btn(C.green)} onClick={() => void go()}>Start board</button>
        {onLeave && <button type="button" style={ghost} onClick={onLeave}>Back to manager</button>}
      </div>
    </main>
  );
}

function PinLock({ onUnlock }: { onUnlock: () => void }) {
  const [pin, setPin2] = useState('');
  const [bad, setBad] = useState(false);
  const [fails, setFails] = useState(0);
  const [until, setUntil] = useState(0);
  const press = async (d: string) => {
    if (Date.now() < until) return;
    const next = (pin + d).slice(0, 8);
    setPin2(next); setBad(false);
    if (next.length >= 4 && (await checkPin(next))) { onUnlock(); return; }
    if (next.length === 8) { const f = fails + 1; setFails(f); setBad(true); setPin2(''); if (f >= 5) setUntil(Date.now() + 30_000); }
  };
  const key: React.CSSProperties = { ...btn('#23262b', C.ink), border: `2px solid ${C.line}`, minHeight: 72, font: '800 28px system-ui' };
  return (
    <div role="dialog" aria-modal="true" aria-label="Board locked" style={{ position: 'fixed', inset: 0, background: C.bg, zIndex: 10, display: 'grid', placeItems: 'center' }}>
      <div style={{ width: 'min(22rem, 90vw)', display: 'grid', gap: 14, textAlign: 'center' }}>
        <h2 style={{ margin: 0, font: '900 32px system-ui' }}>Board locked</h2>
        <div aria-live="polite" style={{ minHeight: 36, font: '800 32px system-ui', letterSpacing: 8 }}>{'●'.repeat(pin.length)}</div>
        {bad && <div role="alert" style={{ color: C.red }}>{fails >= 5 ? 'Too many tries. Wait 30 seconds.' : 'Wrong PIN.'}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" style={key} onClick={() => void press(d)}>{d}</button>)}
          <button type="button" style={key} onClick={() => setPin2('')} aria-label="Clear">C</button>
          <button type="button" style={key} onClick={() => void press('0')}>0</button>
          <button type="button" style={key} onClick={() => setPin2(pin.slice(0, -1))} aria-label="Delete last digit">⌫</button>
        </div>
      </div>
    </div>
  );
}
