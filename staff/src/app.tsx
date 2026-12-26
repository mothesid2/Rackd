import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { FUNCTIONS } from '../../src/shared/contract.ts';
import { TEAM_PERMISSIONS, type TeamPermission } from '../../src/shared/permissions.ts';
import type { PayPeriodType } from '../../src/shared/pay.ts';
import type { Native, Store } from './native/types';
import { Clock, type OpenEntry } from './clock';
import type { Outbox } from './counts';
import { Refused, type Config, type Session } from './session';

export type Fn = keyof typeof FUNCTIONS;
export type Args<F extends Fn> = { [K in (typeof FUNCTIONS)[F][number]]?: unknown };
export interface Place { id: string; name: string; timezone: string; lat: number | null; lng: number | null }
export interface Settings { pay_period_type: PayPeriodType; pay_period_anchor: string; show_estimated_pay: boolean; forgotten_after_hours: number; location_check: boolean; dms_enabled: boolean; doc_sharing: boolean; retention_years: number }
export interface Me { uid: string; name: string; role: 'owner' | 'manager' | 'employee'; timezone: string; permissions: Record<string, boolean>; locations: Place[]; settings: Settings; open_entry: OpenEntry | null }
export interface App {
  me: Me; cfg: Config; native: Native; store: Store; session: Session; clock: Clock;
  path: string; go(path: string, replace?: boolean): void; back(): void; toast(text: string): void; reloadMe(): Promise<void>; signOut(): Promise<void>; waiting: number; syncClock(): Promise<void>; outbox: Outbox; unsent: number; syncCounts(): Promise<void>; unread: number; setUnread(n: number): void;
  can(key: TeamPermission['key']): boolean;
  rpc<T, F extends Fn = Fn>(fn: F, args?: Args<F>): Promise<T>;
}
export const Ctx = createContext<App>(null as unknown as App);
export const useApp = () => useContext(Ctx);
export const KEYS = new Set(TEAM_PERMISSIONS.map((p) => p.key));

const MESSAGES: Record<string, string> = {
  offline: 'You are offline. Try again when you have a connection.', sign_in_again: 'Please sign in again.', wrong_sign_in: 'That email and password do not match.', wrong_password: 'That password is not right.',
  too_many_attempts: 'Too many tries. Wait a few minutes and try again.', account_off: 'Your access was turned off. Ask your manager.', invite_invalid: 'That invite code does not work with this email. Check both, or ask for a new invite.',
  link_invalid: 'That link was used already or has expired. Ask for a new one.', password_too_short: 'Use a password of 10 to 72 characters.', forbidden: 'You do not have access to this.', already_clocked_in: 'You are already clocked in.',
  not_clocked_in: 'You are not clocked in.', already_on_break: 'You are already on a break.', not_on_break: 'You are not on a break.', overlaps_entry: 'This overlaps another time entry.', before_clock_in: 'That is before the clock-in time.',
  reason_required: 'Give a reason for the change.', out_before_in: 'Clock out has to be after clock in.', in_the_future: 'That time is in the future.', break_outside_shift: 'The break has to be inside the shift.', cannot_edit_own_time: 'Someone else has to change your own time.',
  shift_conflict: 'This person already has a shift at that time.', shift_times_invalid: 'Check the start and end times.', trade_closed: 'This trade is closed already.', trade_exists: 'This shift already has an open trade.', shift_started: 'This shift has already started.',
  cannot_approve_own_trade: 'Someone else has to approve your own trade.', shift_not_found: 'This shift is gone.', post_not_found: 'This post is gone.', blocked: 'You cannot message this person.', dms_off: 'Direct messages are turned off.', too_fast: 'You are posting very quickly. Wait a minute.',
  email_invalid: 'Check the email address.', email_in_use: 'This email belongs to someone else already.', owner_only: 'Only the owner can do this.', image_only: 'Choose a JPEG, PNG or WebP photo.', file_too_large: 'That file is too large.', location_required: 'Choose a store.',
  camera_denied: 'Camera access is off. Turn it on in your phone settings, or type the number instead.', camera_unavailable: 'Scanning is not available here. Type the number instead.', employee_not_found: 'This person is no longer on the team.', confirm_sign_in: 'Confirm it is you first.',
  count_not_found: 'This count is not here yet. If it was made on a register, wait until that register is online.', count_closed: 'This count is finished or cancelled.', count_submitted: 'This count was submitted already. Only a recount can be changed now.', not_submitted: 'Submit the count first.', nothing_counted: 'Enter at least one count first.',
  no_items: 'No items match. Choose other items.', options_invalid: 'Check what to put on the sheet.', units_invalid: 'Use whole numbers, zero or more.', name_required: 'Enter a name for the new item.', already_on_sheet: 'This item is on the sheet already.', item_not_found: 'This item is not on this count.', range_too_long: 'Choose a shorter period, two years at most.',
};
export const words = (e: unknown): string => { const c = e instanceof Error ? e.message : String(e); return MESSAGES[c] ?? 'Something went wrong. Please try again.'; };

// ---------------------------------------------------------------- loading, with the last answer kept for offline reading
// Pay, documents and people's details are never kept on the phone.
const KEEP = new Set<Fn>(['ta_me', 'ta_schedule', 'ta_feed_channels', 'ta_feed', 'ta_inventory', 'ta_categories', 'ta_inbox', 'ta_time_entries', 'ta_prefs', 'ct_sessions', 'ct_session', 'ct_results']);
export interface Loaded<T> { data: T | null; error: string; loading: boolean; old: boolean; reload(): Promise<void>; set(v: T): void }
export function useLoad<T, F extends Fn = Fn>(fn: F | null, args: Args<F> = {}, keep = true): Loaded<T> {
  const app = useApp(), key = fn ? `c:${fn}:${JSON.stringify(args)}` : '';
  const [s, setS] = useState<{ key: string; data: T | null; error: string; loading: boolean; old: boolean }>({ key: '', data: null, error: '', loading: !!fn, old: false });
  const current = useRef(key); current.current = key;
  const reload = useCallback(async () => {
    if (!fn) return;
    const save = keep && KEEP.has(fn);
    setS((o) => ({ ...o, key, loading: true, error: '', data: o.key === key ? o.data : null }));
    if (save) { const hit = await app.store.get<T>(key).catch(() => null); if (hit && current.current === key) setS((o) => (o.data ? o : { ...o, data: hit, old: true })); }
    try {
      const data = await app.rpc<T, F>(fn, args);
      if (save) void app.store.set(key, data).catch(() => undefined);
      if (current.current === key) setS({ key, data, error: '', loading: false, old: false });
    } catch (e) { if (current.current === key) setS((o) => ({ ...o, loading: false, error: words(e), old: !!o.data })); }
  }, [key]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { const f = () => void reload(); addEventListener('rackd-resume', f); return () => removeEventListener('rackd-resume', f); }, [reload]);
  return { data: s.key === key ? s.data : null, error: s.error, loading: s.loading, old: s.old, reload, set: (v) => setS((o) => ({ ...o, data: v })) };
}

// ---------------------------------------------------------------- dates, in the business time zone and the phone's own format
const fmt = (tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { timeZone: tz, ...o });
export const time = (at: string | number, tz: string) => fmt(tz, { hour: 'numeric', minute: '2-digit' }).format(new Date(at));
export const day = (at: string | number, tz: string) => fmt(tz, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(at));
export const dateLabel = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) => fmt('UTC', o).format(new Date(d + 'T12:00:00Z'));
export const money = (cents: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(cents / 100);
export function ago(at: string, tz: string): string {
  const m = Math.round((Date.now() - Date.parse(at)) / 60_000);
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 720 ? `${Math.floor(m / 60)} h ago` : `${day(at, tz)}, ${time(at, tz)}`;
}

// ---------------------------------------------------------------- building blocks
const ICONS: Record<string, string> = {
  time: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', schedule: 'M4 9h16M8 3v4M16 3v4M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z', team: 'M4 5h16v11H9l-5 4V5Z', stock: 'M4 8l8-4 8 4v8l-8 4-8-4V8Zm0 0 8 4 8-4M12 12v8',
  more: 'M5 12h.01M12 12h.01M19 12h.01', back: 'M15 5l-7 7 7 7', scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 9v6M10 9v6M14 9v6M17 9v6', bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2ZM10 21h4', next: 'M9 5l7 7-7 7', photo: 'M4 6h16v13H4zM8 11l3 3 3-4 5 6', pin: 'M9 4h6l-1 6 3 3H7l3-3-1-6ZM12 13v7', plus: 'M12 5v14M5 12h14',
};
export const Icon = ({ name, label }: { name: string; label?: string }) => <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3.4 : 1.8} strokeLinecap="round" strokeLinejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}><path d={ICONS[name]} /></svg>;

export function Page({ title, back, action, children }: { title: string; back?: boolean; action?: ReactNode; children: ReactNode }) {
  const app = useApp(), h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.title = `${title} · Rackd Staff`; h.current?.focus({ preventScroll: true }); scrollTo(0, 0); }, [title]);
  return <><header className="top">{back && <button className="iconbtn" onClick={() => app.back()} aria-label="Back"><Icon name="back" /></button>}<h1 ref={h} tabIndex={-1}>{title}</h1><div className="top-action">{action}</div></header><main>{children}</main></>;
}
export function State({ of: l, empty, children }: { of: Loaded<unknown>; empty?: string | false; children?: ReactNode }) {
  return <>{l.old && !l.loading && <p className="note" role="status">Showing what was last saved on this phone.</p>}
    {l.error && !l.old && <div className="note bad" role="alert">{l.error} <button className="link" onClick={() => void l.reload()}>Try again</button></div>}
    {!l.data && l.loading ? <div className="skeleton" role="status" aria-label="Loading"><i /><i /><i /></div> : l.data && empty ? <p className="empty">{empty}</p> : l.data ? children : null}</>;
}
/** A button that shows it is working and reports what went wrong. */
export function Do({ run, children, kind = 'btn', disabled, label }: { run(): Promise<unknown> | unknown; children: ReactNode; kind?: string; disabled?: boolean; label?: string }) {
  const app = useApp(), [busy, setBusy] = useState(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return <button type="button" className={kind} aria-label={label} disabled={disabled || busy} aria-busy={busy} onClick={async () => { setBusy(true); try { await run(); } catch (e) { app.toast(words(e)); } finally { if (here.current) setBusy(false); } }}>{children}</button>;
}
export function Sheet({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const d = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = d.current!; if (!el.open) el.showModal(); }, []);
  return <dialog ref={d} className="sheet" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === d.current) onClose(); }}>
    <div className="sheet-in"><div className="sheet-top"><h2>{title}</h2><button className="link" onClick={onClose}>Close</button></div>{children}</div></dialog>;
}
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
export const Toggle = ({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange(v: boolean): void }) => <label className="toggle"><span>{label}{hint && <small>{hint}</small>}</span><input type="checkbox" role="switch" checked={value} onChange={(e) => onChange(e.target.checked)} /></label>;
export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange(v: T): void; options: [T, string][] }) {
  return <div className="tabs" role="tablist">{options.map(([v, l]) => <button key={v} role="tab" aria-selected={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
export function Row({ to, title, sub, end, onClick }: { to?: string; title: ReactNode; sub?: ReactNode; end?: ReactNode; onClick?(): void }) {
  const app = useApp(), body = <><span className="row-main"><b>{title}</b>{sub && <small>{sub}</small>}</span>{end}{to && <Icon name="next" />}</>;
  return to || onClick ? <button className="row" onClick={onClick ?? (() => app.go(to!))}>{body}</button> : <div className="row">{body}</div>;
}
/** Pay and tax documents open only after the person confirmed it is them. */
export function Private({ why, children }: { why: string; children: ReactNode }) {
  const app = useApp(), [ok, setOk] = useState(app.session.confirmed), [pw, setPw] = useState(''), [bio, setBio] = useState(false), [error, setError] = useState('');
  useEffect(() => { void app.native.biometric.available().then(setBio).catch(() => setBio(false)); }, []);
  useEffect(() => { const t = setInterval(() => setOk(app.session.confirmed), 5000); return () => clearInterval(t); }, []);
  if (ok) return <>{children}</>;
  const done = async (f: () => Promise<void>) => { setError(''); try { await f(); setPw(''); setOk(true); } catch (e) { setError(words(e)); } };
  return <section className="card private"><h2>Confirm it is you</h2><p>{why}</p>
    {bio && <Do run={() => done(async () => { if (!(await app.native.biometric.confirm('Confirm it is you'))) throw new Refused('confirm_sign_in', 403); await app.session.confirmDevice(); })}>Unlock</Do>}
    <form onSubmit={(e) => { e.preventDefault(); void done(() => app.session.confirmPassword(pw)); }}><Field label={bio ? 'Or use your password' : 'Password'}><input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
      {error && <p className="note bad" role="alert">{error}</p>}<button className={bio ? 'btn quiet' : 'btn'}>Continue</button></form></section>;
}
