import { useEffect, useState } from 'react';
import { addDays, fetchRange, formatHours, localDate, monthPeriod, payPeriod, shiftPeriod, summarize, workedByDay, PAY_DISCLAIMER, type Deduction, type OvertimeRule, type Period } from '../../../src/shared/pay.ts';
import { dateLabel, Do, Field, money, Page, Private, State, Tabs, time, useApp, useLoad, words } from '../app';
import { distance, withQueue, type Action, type Punch } from '../clock';

export interface Entry { uid: string; employee_uid: string; employee_name: string; location_id: string; clock_in: string; clock_out: string | null; source: string; notes: string | null; flags: string[]; edited: boolean; breaks: { start: string; end: string | null }[] }
interface MyPay { visible: boolean; hourly_rate_cents?: number | null; worker_type?: string; overtime_rule: OvertimeRule; deductions?: Deduction[] }
export const FLAGS: Record<string, string> = { offline: 'Saved offline', clock_skew: 'Phone clock was off', away: 'Away from the store', forgotten: 'No clock-out yet', double_open: 'Two open entries' };

function ClockCard({ onChange }: { onChange(): void }) {
  const app = useApp(), { me } = app, [queue, setQueue] = useState<Punch[]>([]), open = withQueue(me.open_entry, queue), [, tick] = useState(0), [place, setPlace] = useState(me.locations.length === 1 ? me.locations[0].id : ''), [away, setAway] = useState(false);
  const refresh = async () => setQueue(await app.clock.queue());
  useEffect(() => { void refresh(); }, [me, app.waiting]);
  useEffect(() => { void app.store.get<string>('place').then((p) => { if (p && me.locations.some((l) => l.id === p)) setPlace((o) => o || p); }); const t = setInterval(() => tick((n) => n + 1), 20_000); return () => clearInterval(t); }, []);
  const punch = async (action: Action) => {
    let dist: number | null = null; const at = me.locations.find((l) => l.id === place);
    if (action === 'in' && me.settings.location_check && at?.lat != null && at.lng != null) { const p = await app.native.position(); if (p) dist = distance(p, { lat: at.lat, lng: at.lng }); }
    const r = await app.clock.punch(action, { location: action === 'in' ? place || null : null, distance: dist });
    if (!r.ok) app.toast(words(r.error)); else { setAway(!!dist && dist > 250); if (action === 'in') void app.store.set('place', place); }
    await app.syncClock(); await app.reloadMe(); await refresh(); onChange();
  };
  const ms = open ? workedByDay({ clock_in: open.clock_in, clock_out: null, breaks: [] }, me.timezone).reduce((s, d) => s + d.ms, 0) : 0;
  return <section className={`card clock ${open ? (open.break_start ? 'paused' : 'on') : ''}`} aria-live="polite">
    <p className="clock-state">{open ? (open.break_start ? `On break since ${time(open.break_start, me.timezone)}` : `Clocked in at ${time(open.clock_in, me.timezone)}`) : 'You are clocked out'}</p>
    {open && <p className="clock-time">{formatHours(ms)}<small>since you clocked in</small></p>}
    {!open && me.locations.length > 1 && <Field label="Store"><select value={place} onChange={(e) => setPlace(e.target.value)}><option value="">Choose a store</option>{me.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
    <div className="buttons">{open ? <><Do run={() => punch('out')}>Clock out</Do>{open.break_start ? <Do kind="btn quiet" run={() => punch('break_end')}>End break</Do> : <Do kind="btn quiet" run={() => punch('break_start')}>Start break</Do>}</> : <Do kind="btn go" disabled={!place} run={() => punch('in')}>Clock in</Do>}</div>
    {away && <p className="note" role="status">You seem to be away from the store. You are clocked in; your manager will see a note.</p>}
  </section>;
}
export function EntryLine({ e, tz, onEdit }: { e: Entry; tz: string; onEdit?(): void }) {
  const ms = workedByDay(e, tz).reduce((s, d) => s + d.ms, 0);
  return <li className="entry"><div><b>{time(e.clock_in, tz)} to {e.clock_out ? time(e.clock_out, tz) : 'now'}</b><span>{formatHours(ms)}</span></div>
    {e.breaks.map((b) => <small key={b.start}>Break {time(b.start, tz)} to {b.end ? time(b.end, tz) : 'now'}</small>)}
    {e.edited && <small className="mark">Edited by manager</small>}{e.flags.map((f) => <small key={f} className="mark">{FLAGS[f] ?? f}</small>)}
    {onEdit && <button className="link" onClick={onEdit}>Change</button>}</li>;
}
export function Days({ entries, period, tz, onEdit }: { entries: Entry[]; period: Period; tz: string; onEdit?(e: Entry): void }) {
  const by = new Map<string, Entry[]>();
  for (const e of entries) { const d = localDate(e.clock_in, tz); if (d >= period.start && d < period.end) by.set(d, [...(by.get(d) ?? []), e]); }
  if (!by.size) return <p className="empty">No hours here yet.</p>;
  const s = summarize(entries, period, { tz, overtime: 'none', type: 'weekly', anchor: period.start });
  return <>{[...by].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([d, list]) => <section key={d} className="dayblock"><h3>{dateLabel(d)}<span>{formatHours(s.days.find((x) => x.date === d)?.ms ?? 0)}</span></h3><ul>{list.map((e) => <EntryLine key={e.uid} e={e} tz={tz} onEdit={onEdit && (() => onEdit(e))} />)}</ul></section>)}</>;
}
function Pay({ entries, period }: { entries: Entry[]; period: Period }) {
  const { me } = useApp(), pay = useLoad<MyPay>('ta_my_pay', {}, false);
  return <State of={pay}>{pay.data && (!pay.data.visible || pay.data.hourly_rate_cents == null ? <p className="empty">Estimated pay is not shown for your account.</p> : (() => {
    const s = summarize(entries, period, { tz: me.timezone, overtime: pay.data.overtime_rule, type: me.settings.pay_period_type, anchor: me.settings.pay_period_anchor, rateCents: pay.data.hourly_rate_cents, deductions: pay.data.deductions });
    return <section className="card"><dl className="sum"><div><dt>Regular hours</dt><dd>{formatHours(s.regularMs)}</dd></div>{s.overtimeMs > 0 && <div><dt>Overtime hours</dt><dd>{formatHours(s.overtimeMs)}</dd></div>}<div><dt>Hourly rate</dt><dd>{money(pay.data.hourly_rate_cents)}</dd></div>
      <div className="strong"><dt>Estimated gross pay</dt><dd>{money(s.grossCents ?? 0)}</dd></div>
      {s.deductions.length > 0 && <><div className="head"><dt>Estimated deductions (estimate only)</dt><dd /></div>{s.deductions.map((d) => <div key={d.name}><dt>{d.name}</dt><dd>-{money(d.cents)}</dd></div>)}<div className="strong"><dt>Estimated net</dt><dd>{money(s.netCents ?? 0)}</dd></div></>}</dl>
      <p className="small">{PAY_DISCLAIMER}</p></section>;
  })())}</State>;
}
type View = 'period' | 'day' | 'month';
export function Time() {
  const app = useApp(), { me } = app, tz = me.timezone, s = me.settings, today = localDate(Date.now(), tz);
  const [view, setView] = useState<View>('period'), [at, setAt] = useState(today), [showPay, setShowPay] = useState(false);
  const period: Period = view === 'day' ? { start: at, end: addDays(at, 1) } : view === 'month' ? monthPeriod(at) : payPeriod(at, s.pay_period_type, s.pay_period_anchor);
  const r = fetchRange(period, tz, s.pay_period_type, s.pay_period_anchor), entries = useLoad<Entry[]>('ta_time_entries', { p_start: r.from, p_end: r.to });
  const move = (by: -1 | 1) => setAt(view === 'day' ? addDays(at, by) : view === 'month' ? shiftPeriod(period, by, 'monthly', '2000-01-01').start : shiftPeriod(period, by, s.pay_period_type, s.pay_period_anchor).start);
  const total = entries.data ? summarize(entries.data, period, { tz, overtime: 'none', type: s.pay_period_type, anchor: s.pay_period_anchor }) : null;
  return <Page title="Time"><ClockCard onChange={() => void entries.reload()} />
    <Tabs value={view} onChange={(v) => { setView(v); setAt(today); }} options={[['period', 'Pay period'], ['day', 'Day'], ['month', 'Month']]} />
    <div className="stepper"><button className="iconbtn" aria-label="Earlier" onClick={() => move(-1)}>‹</button><div><b>{view === 'day' ? dateLabel(at) : view === 'month' ? dateLabel(period.start, { month: 'long', year: 'numeric' }) : `${dateLabel(period.start, { month: 'short', day: 'numeric' })} to ${dateLabel(addDays(period.end, -1), { month: 'short', day: 'numeric' })}`}</b><span>{total ? `${formatHours(total.ms)} worked` : ' '}</span></div><button className="iconbtn" aria-label="Later" disabled={period.end > today} onClick={() => move(1)}>›</button></div>
    <State of={entries}>{entries.data && <Days entries={entries.data} period={period} tz={tz} />}</State>
    {view === 'period' && s.show_estimated_pay && entries.data && (showPay ? <Private why="Your pay is private. This keeps it that way if someone picks up your phone."><Pay entries={entries.data} period={period} /></Private> : <button className="btn quiet wide" onClick={() => setShowPay(true)}>See estimated pay</button>)}
    <PushCard />
  </Page>;
}
/** Asked here, after the person has used the app, and only once. Never at first launch. */
function PushCard() {
  const app = useApp(), [show, setShow] = useState(false);
  useEffect(() => { void (async () => { if (!app.me.open_entry || await app.store.get('push-asked')) return; setShow((await app.native.push.permission()) === 'ask'); })(); }, [app.me.open_entry?.uid]);
  if (!show) return null;
  const close = () => { setShow(false); void app.store.set('push-asked', true); };
  return <section className="card"><h2>Hear about schedule changes?</h2><p>Get a notification when your shifts or trades change. The app works the same without it, and you can choose topics in Settings.</p><div className="buttons"><Do run={async () => { await turnOnPush(app); close(); }}>Turn on notifications</Do><button className="btn quiet" onClick={close}>Not now</button></div></section>;
}
export async function turnOnPush(app: ReturnType<typeof useApp>): Promise<boolean> {
  const d = await app.native.push.register(app.cfg.vapidPublicKey);
  if (!d) { app.toast('Notifications are off. Your messages are still in the app under More, Inbox.'); return false; }
  await app.rpc('ta_device_save', { p_platform: app.native.platform, p_token: d.token, p_p256dh: d.p256dh ?? null, p_auth: d.auth ?? null, p_old_token: await app.store.get('push') });
  await app.store.set('push', d.token); app.toast('Notifications are on.'); return true;
}
