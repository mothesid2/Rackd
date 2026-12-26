import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Ctx, Icon, words, type App, type Me } from './app';
import { Clock } from './clock';
import { Outbox } from './counts';
import { native } from './native';
import type { Native, Store } from './native/types';
import { Offline, Session, type Config } from './session';
import { SignIn } from './screens/signin';
import { screen } from './screens';

const cfg = (window as unknown as { RACKD_STAFF: Config }).RACKD_STAFF;
const here = () => location.pathname + location.search;

function Root({ n, store }: { n: Native; store: Store }) {
  const session = useMemo(() => new Session(cfg, n.secure, store), []);
  const [state, setState] = useState<'start' | 'out' | 'in' | 'stuck'>('start'), [me, setMe] = useState<Me | null>(null), [path, setPath] = useState(here()), [note, setNote] = useState(''), [waiting, setWaiting] = useState(0), [unsent, setUnsent] = useState(0), [unread, setUnread] = useState(0);
  const clock = useRef<Clock>(null as unknown as Clock), outbox = useRef<Outbox>(null as unknown as Outbox), noteTimer = useRef(0), depth = useRef(0), meRef = useRef<Me | null>(null);
  const toast = useCallback((t: string) => { setNote(t); clearTimeout(noteTimer.current); noteTimer.current = window.setTimeout(() => setNote(''), 5000); }, []);
  const go = useCallback((p: string, replace = false) => { if (replace) history.replaceState(null, '', p); else { history.pushState(null, '', p); depth.current++; } setPath(p); }, []);
  const back = useCallback(() => { if (depth.current > 0) { depth.current--; history.back(); } else go('/time', true); }, []);
  const rpc = useCallback(<T,>(fn: string, args: object = {}) => session.rpc<T>(fn, args), []);

  const loadMe = useCallback(async () => {
    try { const m = await session.rpc<Me>('ta_me', {}); meRef.current = m; setMe(m); await store.set('me', m); setState('in'); }
    catch (e) {
      if (!(await session.restore())) return;
      const saved = meRef.current ?? await store.get<Me>('me');
      if (saved && e instanceof Offline) { meRef.current = saved; setMe(saved); setState('in'); } else if (!meRef.current) setState('stuck');
    }
  }, []);
  const syncClock = useCallback(async () => {
    if (!clock.current) return;
    const had = (await clock.current.queue()).length;
    try { const bad = await clock.current.flush(); if (bad.length) toast(bad.some((b) => !b.ok) ? 'A clock event saved offline did not fit your time card. Your manager will see it.' : 'Your phone clock looks off. Your manager may check the time.'); }
    catch { /* still offline */ }
    const left = (await clock.current.queue()).length; setWaiting(left);
    if (had && !left) await loadMe();
  }, []);
  const syncCounts = useCallback(async () => {
    if (!outbox.current) return;
    try { const bad = await outbox.current.flush(); if (bad.length) toast(`Some count changes were not used. ${words(new Error(bad[0]))}`); } catch { /* still offline */ }
    setUnsent((await outbox.current.queue()).length);
  }, []);
  const start = useCallback(async () => { clock.current = new Clock(store, (f, a) => session.rpc(f, a), await session.deviceId()); outbox.current = new Outbox(store, (f, a) => session.rpc(f, a), await session.deviceId()); void syncCounts(); setWaiting((await clock.current.queue()).length); await loadMe(); void syncClock();
    const crash = await store.get<object>('crash'); if (crash) await session.reportCrash(crash).then(() => store.del('crash')).catch(() => undefined); }, []);

  useEffect(() => {
    session.onSignedOut = () => { meRef.current = null; setMe(null); setState('out'); void n.reminders.clear().catch(() => undefined); };
    void (async () => { if (here().startsWith('/link/')) setState('out'); else if (await session.restore()) await start(); else setState('out'); })();
    n.onApp({
      resume: () => { void syncClock(); void syncCounts(); if (meRef.current) { void loadMe(); dispatchEvent(new Event('rackd-resume')); } },
      back: () => { const open = [...document.querySelectorAll('dialog[open]')].pop(); if (open) { open.dispatchEvent(new Event('cancel', { cancelable: true })); return true; } if (depth.current > 0) { back(); return true; } return false; },
      link: (p) => go(p),
    });
    n.push.onOpen((p) => { if (p.startsWith('/')) go(p); });
    n.push.onToken((d) => { void (async () => { const old = await store.get<string>('push'); if (old && old !== d.token && meRef.current) { await session.rpc('ta_device_save', { p_platform: n.platform, p_token: d.token, p_old_token: old }).catch(() => undefined); await store.set('push', d.token); } })(); });
    const pop = () => setPath(here()); addEventListener('popstate', pop);
    const t = setInterval(() => { if (!document.hidden) { void syncClock(); void syncCounts(); } }, 30_000);
    return () => { removeEventListener('popstate', pop); clearInterval(t); };
  }, []);

  const signOut = useCallback(async () => {
    const token = await store.get<string>('push');
    if (token) { await session.rpc('ta_device_remove', { p_token: token }).catch(() => undefined); await n.push.unregister().catch(() => undefined); }
    const device = await session.deviceId();
    await session.signOut(); await store.clear(); await store.set('device', device); history.replaceState(null, '', '/time'); setPath('/time'); depth.current = 0;
  }, []);

  if (state === 'start') return <div className="splash" role="status" aria-label="Loading"><img src="/icons/mark.svg" alt="" width="72" height="72" /></div>;
  if (state === 'stuck') return <div className="splash"><p>Could not load your account. Check your connection.</p><button className="btn" onClick={() => void loadMe()}>Try again</button><button className="link" onClick={() => void signOut()}>Sign out</button></div>;
  if (state === 'out' || !me) return <SignIn session={session} cfg={cfg} path={path} onIn={async () => { if (here().startsWith('/link/')) go('/time', true); await start(); }} />;
  const app: App = { me, cfg, native: n, store, session, clock: clock.current, path, go, back, toast, reloadMe: loadMe, signOut, waiting, syncClock, outbox: outbox.current, unsent, syncCounts, unread, setUnread, can: (k) => me.permissions[k] === true, rpc: rpc as App['rpc'] };
  const tab = path.split(/[/?]/)[1] || 'time';
  const tabs: [string, string, string][] = [['time', 'Time', 'time'], ['schedule', 'Schedule', 'schedule'], ['feed', 'Team', 'team'], ...(app.can('view_inventory') ? [['inventory', 'Stock', 'stock'] as [string, string, string]] : []), ['more', 'More', 'more']];
  const on = tabs.some((t) => t[0] === tab) ? tab : 'more';
  return <Ctx.Provider value={app}>
    <div className="app">{waiting > 0 && <p className="banner" role="status">{waiting === 1 ? '1 clock event is' : `${waiting} clock events are`} saved on this phone and will be sent when you are online.</p>}{unsent > 0 && <p className="banner" role="status">{unsent === 1 ? '1 count change is' : `${unsent} count changes are`} saved on this phone and will be sent when you are online.</p>}{screen(path)}</div>
    <nav className="bar" aria-label="Main">{tabs.map(([k, l, i]) => <button key={k} aria-current={k === on ? 'page' : undefined} onClick={() => go('/' + k)}><Icon name={i} />{l}{k === 'more' && unread > 0 && <span className="dot"><span className="sr">{unread} unread</span></span>}</button>)}</nav>
    <div className="toast" role="status" aria-live="polite">{note && <span>{note}</span>}</div>
  </Ctx.Provider>;
}

void (async () => {
  const root = createRoot(document.getElementById('root')!);
  try { const n = await native(); root.render(<Root n={n} store={await n.store()} />); }
  catch (e) { root.render(<div className="splash"><p>{words(e)}</p><button className="btn" onClick={() => location.reload()}>Try again</button></div>); }
})();
// Crash reports: a short message and where it happened. Never names, times, pay or anything typed.
const report = (m: unknown, at: string) => { const s = (m instanceof Error ? `${m.name}: ${m.message}` : 'error').replace(/[\w.+-]+@[\w.-]+/g, '(email)').replace(/\d{3,}/g, '#').slice(0, 200); void native().then((n) => n.store()).then((k) => k.set('crash', { s, at: at.slice(0, 200), when: new Date().toISOString() })).catch(() => undefined); };
addEventListener('error', (e) => report(e.error, `${e.filename.split('/').pop()}:${e.lineno}:${e.colno}`)); addEventListener('unhandledrejection', (e) => { if (!(e.reason instanceof Offline)) report(e.reason, 'promise'); });
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') void navigator.serviceWorker?.register('/sw.js').catch(() => undefined);
