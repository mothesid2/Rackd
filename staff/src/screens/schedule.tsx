import { useEffect, useState } from 'react';
import { addDays, localDate, localTime, workWeekStart, zonedToUtc } from '../../../src/shared/pay.ts';
import { dateLabel, day, Do, Field, Icon, Page, Sheet, State, Tabs, time, useApp, useLoad, words, type App } from '../app';

export interface Shift { uid: string; location_id: string; employee_uid: string | null; employee_name: string | null; start: string; end: string; role: string | null; notes: string | null }
interface Trade { uid: string; shift_uid: string; status: string; note: string | null; requested_by: string; requested_by_name: string; target_uid: string | null; accepted_by: string | null; accepted_by_name: string | null; swap_shift_uid: string | null; start: string; end: string; swap_start: string | null; swap_end: string | null; warnings: string[] }
interface Schedule { shifts: Shift[]; trades: Trade[] }
export interface Person { uid: string; name: string; role: 'owner' | 'manager' | 'employee'; active?: boolean; clocked_in?: boolean; app?: 'active' | 'off' | 'invited' | 'none'; email?: string | null }
const WARN: Record<string, string> = { overlap: 'would work two shifts at once', overtime: 'would go into overtime' };
const place = (app: App, id: string) => (app.me.locations.length > 1 ? app.me.locations.find((l) => l.id === id)?.name : null);
const zone = (app: App, id: string) => app.me.locations.find((l) => l.id === id)?.timezone ?? app.me.timezone;

/** Reminders an hour before my own shifts, set on the phone itself so they come without a connection. */
export async function planReminders(app: App, shifts: Shift[]): Promise<void> {
  if (!(await app.store.get('reminders'))) return;
  const mine = shifts.filter((s) => s.employee_uid === app.me.uid && Date.parse(s.start) - 3_600_000 > Date.now()).slice(0, 30);
  await app.native.reminders.set(mine.map((s) => ({ id: parseInt(s.uid.replace(/-/g, '').slice(0, 7), 16), at: new Date(Date.parse(s.start) - 3_600_000), title: 'Shift in 1 hour', body: `${time(s.start, zone(app, s.location_id))} to ${time(s.end, zone(app, s.location_id))}` })));
}
export function ScheduleScreen({ trades = false }: { trades?: boolean }) {
  const app = useApp(), { me } = app, tz = me.timezone, first = workWeekStart(localDate(Date.now(), tz), me.settings.pay_period_type, me.settings.pay_period_anchor);
  const [tab, setTab] = useState<'mine' | 'team' | 'trades'>(trades ? 'trades' : 'mine'), [week, setWeek] = useState(first), [open, setOpen] = useState<Shift | null>(null), [edit, setEdit] = useState<Partial<Shift> | null>(null);
  const from = new Date(zonedToUtc(week, '00:00', tz)).toISOString(), to = new Date(zonedToUtc(addDays(week, 7), '00:00', tz)).toISOString();
  const s = useLoad<Schedule>('ta_schedule', { p_start: from, p_end: to }), manage = app.can('manage_schedule');
  useEffect(() => { if (trades) setTab('trades'); }, [trades]);
  useEffect(() => { const a = new Date().toISOString(), b = new Date(Date.now() + 14 * 86_400_000).toISOString(); void app.rpc<Schedule>('ta_schedule', { p_start: a, p_end: b }).then((d) => planReminders(app, d.shifts)).catch(() => undefined); }, []);
  const shown = (s.data?.shifts ?? []).filter((x) => tab === 'team' || x.employee_uid === me.uid || !x.employee_uid), days = Array.from({ length: 7 }, (_, i) => addDays(week, i)), today = localDate(Date.now(), tz);
  return <Page title="Schedule" action={manage && tab !== 'trades' && <button className="iconbtn" aria-label="Add shift" onClick={() => setEdit({ start: new Date(zonedToUtc(week > today ? week : today, '09:00', tz)).toISOString(), end: new Date(zonedToUtc(week > today ? week : today, '17:00', tz)).toISOString(), location_id: me.locations[0]?.id })}><Icon name="plus" /></button>}>
    <Tabs value={tab} onChange={(v) => setTab(v)} options={[['mine', 'Mine'], ['team', 'Team'], ['trades', 'Trades']]} />
    {tab === 'trades' ? <State of={s} empty={s.data?.trades.length === 0 && 'No trades right now. Open one of your shifts to offer it to a coworker.'}>{s.data?.trades.map((t) => <TradeCard key={t.uid} t={t} mine={(s.data?.shifts ?? []).filter((x) => x.employee_uid === me.uid && Date.parse(x.start) > Date.now())} done={s.reload} />)}</State> : <>
      <div className="stepper"><button className="iconbtn" aria-label="Week before" onClick={() => setWeek(addDays(week, -7))}>‹</button><div><b>{dateLabel(week, { month: 'short', day: 'numeric' })} to {dateLabel(addDays(week, 6), { month: 'short', day: 'numeric' })}</b><span>{week === first ? 'This week' : ' '}</span></div><button className="iconbtn" aria-label="Week after" onClick={() => setWeek(addDays(week, 7))}>›</button></div>
      <State of={s}>{days.map((d) => { const list = shown.filter((x) => localDate(x.start, zone(app, x.location_id)) === d); return <section key={d} className={`dayblock ${d === today ? 'today' : ''}`}><h3>{dateLabel(d)}{d === today && <span>Today</span>}</h3>{list.length ? <ul>{list.map((x) => <li key={x.uid}><button className={`shift ${x.employee_uid === me.uid ? 'mine' : ''} ${x.employee_uid ? '' : 'open'}`} onClick={() => setOpen(x)}><b>{time(x.start, zone(app, x.location_id))} to {time(x.end, zone(app, x.location_id))}</b><small>{[x.employee_uid === me.uid ? 'You' : x.employee_name ?? 'Open shift', x.role, place(app, x.location_id)].filter(Boolean).join(', ')}</small></button></li>)}</ul> : <p className="none">{tab === 'mine' ? 'Off' : 'Nobody scheduled'}</p>}</section>; })}</State></>}
    {open && <ShiftSheet s={open} close={() => setOpen(null)} edit={manage ? () => { setEdit(open); setOpen(null); } : undefined} done={s.reload} />}
    {edit && <EditShift s={edit} close={() => setEdit(null)} done={s.reload} />}
  </Page>;
}
function ShiftSheet({ s, close, edit, done }: { s: Shift; close(): void; edit?(): void; done(): Promise<void> }) {
  const app = useApp(), tz = zone(app, s.location_id), mine = s.employee_uid === app.me.uid, soon = Date.parse(s.start) > Date.now(), [to, setTo] = useState(''), [note, setNote] = useState('');
  const people = useLoad<Person[]>(mine && soon ? 'ta_people' : null, {}, false);
  return <Sheet title={mine ? 'Your shift' : s.employee_name ?? 'Open shift'} onClose={close}>
    <p className="big">{day(s.start, tz)}<br />{time(s.start, tz)} to {time(s.end, tz)}</p><p>{[s.role, place(app, s.location_id)].filter(Boolean).join(', ')}</p>{s.notes && <p>{s.notes}</p>}
    {mine && soon && <><Field label="Offer this shift to"><select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Anyone on the team</option>{people.data?.filter((p) => p.uid !== app.me.uid && p.active !== false).map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select></Field><Field label="Note (optional)"><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
      <Do run={async () => { await app.rpc('ta_trade_request', { p_shift: s.uid, p_target: to || null, p_note: note || null }); app.toast('Offered. You keep the shift until a manager approves the trade.'); close(); await done(); }}>Ask to trade</Do></>}
    {!s.employee_uid && soon && <Do run={async () => { await app.rpc('ta_trade_request', { p_shift: s.uid }); app.toast('Sent to your manager for approval.'); close(); await done(); }}>Ask for this shift</Do>}
    {edit && <button className="btn quiet" onClick={edit}>Change shift</button>}
  </Sheet>;
}
function EditShift({ s, close, done }: { s: Partial<Shift>; close(): void; done(): Promise<void> }) {
  const app = useApp(), [loc, setLoc] = useState(s.location_id ?? ''), tz = zone(app, loc), people = useLoad<Person[]>('ta_people', {}, false);
  const [who, setWho] = useState(s.employee_uid ?? ''), [d, setD] = useState(localDate(s.start!, tz)), [a, setA] = useState(localTime(s.start!, tz)), [b, setB] = useState(localTime(s.end!, tz)), [role, setRole] = useState(s.role ?? ''), [notes, setNotes] = useState(s.notes ?? ''), [error, setError] = useState('');
  return <Sheet title={s.uid ? 'Change shift' : 'New shift'} onClose={close}><form onSubmit={(e) => { e.preventDefault(); void (async () => { try {
    const start = zonedToUtc(d, a, tz), end = zonedToUtc(b <= a ? addDays(d, 1) : d, b, tz);
    await app.rpc('ta_shift_save', { p_uid: s.uid ?? null, p_location: loc, p_start: new Date(start).toISOString(), p_end: new Date(end).toISOString(), p_employee: who || null, p_role: role || null, p_notes: notes || null }); close(); await done();
  } catch (x) { setError(words(x)); } })(); }}>
    <Field label="Person"><select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Open shift</option>{people.data?.filter((p) => p.active !== false).map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select></Field>
    <Field label="Day"><input type="date" value={d} onChange={(e) => setD(e.target.value)} required /></Field>
    <div className="two"><Field label="Start"><input type="time" value={a} onChange={(e) => setA(e.target.value)} required /></Field><Field label="End" hint={b <= a ? 'Ends the next day' : undefined}><input type="time" value={b} onChange={(e) => setB(e.target.value)} required /></Field></div>
    {app.me.locations.length > 1 && <Field label="Store"><select value={loc} onChange={(e) => setLoc(e.target.value)} required>{app.me.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
    <Field label="Role (optional)"><input value={role} maxLength={60} onChange={(e) => setRole(e.target.value)} /></Field><Field label="Notes (optional)"><input value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} /></Field>
    {error && <p className="note bad" role="alert">{error}</p>}<button className="btn">Save shift</button>
    {s.uid && <Do kind="btn danger" run={async () => { if (!confirm('Remove this shift? The person will be told.')) return; await app.rpc('ta_shift_delete', { p_uid: s.uid }); close(); await done(); }}>Remove shift</Do>}
  </form></Sheet>;
}
function TradeCard({ t, mine, done }: { t: Trade; mine: Shift[]; done(): Promise<void> }) {
  const app = useApp(), me = app.me.uid, tz = app.me.timezone, [swap, setSwap] = useState(''), [warn, setWarn] = useState(t.warnings), own = t.requested_by === me, pickup = t.requested_by === t.accepted_by;
  const run = (fn: 'ta_trade_accept' | 'ta_trade_cancel', args: object, say: string) => async () => { await app.rpc(fn, { p_trade: t.uid, ...args }); app.toast(say); await done(); };
  const state = t.status === 'requested' ? 'Waiting for a coworker' : t.status === 'accepted' ? 'Waiting for a manager' : t.status === 'approved' ? 'Approved' : t.status === 'declined' ? 'Declined' : 'Cancelled';
  const decide = async (ok: boolean) => { const r = await app.rpc<{ ok: boolean; warnings?: string[] }>('ta_trade_decide', { p_trade: t.uid, p_approve: ok }); if (!r.ok) { setWarn(r.warnings ?? []); app.toast('This trade cannot be approved.'); } else { app.toast(ok ? 'Approved. The schedule is updated.' : 'Declined.'); await done(); } };
  return <section className="card trade"><p className="tag">{state}</p><h2>{day(t.start, tz)}, {time(t.start, tz)} to {time(t.end, tz)}</h2>
    <p>{pickup ? `${own ? 'You asked' : `${t.requested_by_name} asked`} for this open shift.` : `${own ? 'You are' : `${t.requested_by_name} is`} offering this shift.${t.accepted_by_name ? ` ${t.accepted_by === me ? 'You' : t.accepted_by_name} accepted${t.swap_start ? ` and would give ${day(t.swap_start, tz)}, ${time(t.swap_start, tz)}` : ''}.` : ''}`}</p>{t.note && <p>“{t.note}”</p>}
    {warn.length > 0 && <p className="note bad">Not possible: {[...new Set(warn)].map((w) => `someone ${WARN[w] ?? w}`).join(', ')}.</p>}
    <div className="buttons">
      {t.status === 'requested' && !own && <>{mine.length > 0 && <Field label="Give a shift in return (optional)"><select value={swap} onChange={(e) => setSwap(e.target.value)}><option value="">Just take the shift</option>{mine.map((x) => <option key={x.uid} value={x.uid}>{day(x.start, tz)}, {time(x.start, tz)}</option>)}</select></Field>}<Do run={run('ta_trade_accept', { p_swap: swap || null }, 'Accepted. A manager still has to approve it.')}>Accept</Do></>}
      {t.status === 'accepted' && app.can('approve_shift_trades') && (app.me.role === 'owner' || ![t.requested_by, t.accepted_by].includes(me)) && <><Do run={() => decide(true)} disabled={warn.length > 0}>Approve</Do><Do kind="btn quiet" run={() => decide(false)}>Decline</Do></>}
      {['requested', 'accepted'].includes(t.status) && (own || t.accepted_by === me) && <Do kind="btn quiet" run={run('ta_trade_cancel', {}, 'Cancelled.')}>Cancel</Do>}
    </div></section>;
}
