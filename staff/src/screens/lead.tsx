// Screens for managers and owners: people, team hours and the sales audit.
import { useState } from 'react';
import { addDays, fetchRange, formatHours, hoursCsv, localDate, localTime, payPeriod, shiftPeriod, summarize, zonedToUtc, type OvertimeRule } from '../../../src/shared/pay.ts';
import { combineSales, type SalesRow } from '../../../src/shared/sales.ts';
import { ago, dateLabel, day, Do, Field, money, Page, Private, Row, Sheet, State, time, useApp, useLoad, words, type App } from '../app';
import { Days, FLAGS, type Entry } from './time';
import type { Person } from './schedule';

interface Paid extends Person { pay?: { hourly_rate_cents?: number | null; overtime_rule?: OvertimeRule } }
const b64 = (s: string) => { let o = ''; for (const x of new TextEncoder().encode(s)) o += String.fromCharCode(x); return btoa(o); };
export async function saveCsv(app: App, name: string, text: string): Promise<void> {
  if (await app.native.shareFile(name, b64(text), 'text/csv')) return;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
export function People() {
  const app = useApp(), p = useLoad<Person[]>('ta_people', {}, false), [pick, setPick] = useState<Person | null>(null), can = app.can('clock_others');
  return <Page title="People" back><State of={p}><div className="list">{p.data?.filter((x) => x.active !== false).map((x) => <Row key={x.uid} title={x.name} sub={[x.role === 'owner' ? 'Owner' : x.role === 'manager' ? 'Manager' : 'Employee', { active: 'uses the app', invited: 'invited', off: 'app access off', none: 'no app access' }[x.app ?? 'none']].join(', ')} end={x.clocked_in ? <span className="tag ok">Clocked in</span> : undefined} onClick={() => setPick(x)} />)}</div></State>
    {pick && <PersonSheet p={pick} can={can} close={() => setPick(null)} done={p.reload} />}</Page>;
}
function PersonSheet({ p, can, close, done }: { p: Person; can: boolean; close(): void; done(): Promise<void> }) {
  const app = useApp(), [email, setEmail] = useState(p.email ?? ''), [code, setCode] = useState<{ code: string; email: string } | null>(null), [loc, setLoc] = useState(app.me.locations[0]?.id ?? ''), access = app.me.role === 'owner' || (app.me.role === 'manager' && p.role === 'employee');
  const clock = async (a: 'in' | 'out') => { const r = await app.rpc<{ ok: boolean; error?: string }>('ta_clock', { p_action: a, p_event: crypto.randomUUID(), p_employee: p.uid, p_location: a === 'in' ? loc : null }); if (!r.ok) throw new Error(r.error); app.toast(`${p.name} is clocked ${a}.`); close(); await done(); };
  return <Sheet title={p.name} onClose={close}><div className="stack">
    {can && p.uid !== app.me.uid && <>{!p.clocked_in && app.me.locations.length > 1 && <Field label="Store"><select value={loc} onChange={(e) => setLoc(e.target.value)}>{app.me.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}<Do run={() => clock(p.clocked_in ? 'out' : 'in')}>{p.clocked_in ? 'Clock out' : 'Clock in'}</Do></>}
    {access && p.uid !== app.me.uid && (code ? <div className="note"><p>Give {p.name} this code. It works once, for 7 days, with {code.email}.</p><p className="code">{code.code}</p></div> : <>
      {p.app === 'active' ? <Do kind="btn danger" run={async () => { await app.rpc('ta_account_set', { p_employee: p.uid, p_active: false }); app.toast('App access is off and every device is signed out.'); close(); await done(); }}>Turn off app access</Do> : <>
        <Field label="Email for the invite"><input type="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} /></Field><Do kind="btn quiet" disabled={!email} run={async () => { setCode(await app.rpc('ta_invite', { p_employee: p.uid, p_email: email })); await done(); }}>{p.app === 'invited' ? 'Make a new invite code' : 'Invite to the app'}</Do></>}</>)}
  </div></Sheet>;
}
export function TeamHours() {
  const app = useApp(), { me } = app, tz = me.timezone, s = me.settings, [at, setAt] = useState(localDate(Date.now(), tz)), [who, setWho] = useState<string | null>(null), [edit, setEdit] = useState<Partial<Entry> | null>(null);
  const period = payPeriod(at, s.pay_period_type, s.pay_period_anchor), r = fetchRange(period, tz, s.pay_period_type, s.pay_period_anchor), all = useLoad<Entry[]>('ta_time_entries', { p_start: r.from, p_end: r.to, p_all: true }, false), people = useLoad<Paid[]>('ta_people', {}, false), can = app.can('edit_time_entries');
  const review = useLoad<{ punches: { uid: string; employee_name: string; action: string; at: string; problem: string }[]; entries: Entry[] }>(can ? 'ta_time_review' : null, {}, false);
  const list = (people.data ?? []).map((p) => { const mine = (all.data ?? []).filter((e) => e.employee_uid === p.uid); const rules = { tz, overtime: p.pay?.overtime_rule ?? 'weekly_over_40' as OvertimeRule, type: s.pay_period_type, anchor: s.pay_period_anchor, rateCents: p.pay?.hourly_rate_cents ?? null }; return { p, mine, rules, sum: summarize(mine, period, rules) }; }).filter((x) => x.sum.ms > 0 || x.p.active !== false);
  const reload = async () => { await Promise.all([all.reload(), review.reload()]); }, one = list.find((x) => x.p.uid === who);
  const table = <><div className="list">{list.map((x) => <Row key={x.p.uid} title={x.p.name} sub={[x.sum.overtimeMs > 0 && `${formatHours(x.sum.overtimeMs)} overtime`, x.sum.grossCents != null && `Estimated gross ${money(x.sum.grossCents)}`].filter(Boolean).join(', ') || undefined} end={<b>{formatHours(x.sum.ms)}</b>} onClick={() => setWho(x.p.uid)} />)}</div>
    <Do kind="btn quiet wide" run={() => saveCsv(app, `hours-${period.start}.csv`, hoursCsv(list.map((x) => ({ name: x.p.name, entries: x.mine, rules: x.rules })), period))}>Export hours (CSV)</Do></>;
  return <Page title="Team hours" back>
    {!!review.data && review.data.punches.length + review.data.entries.length > 0 && <section className="card"><h2>Needs a look</h2><ul className="plain">{review.data.entries.map((e) => <li key={e.uid}><b>{e.employee_name}</b>, {day(e.clock_in, tz)} {time(e.clock_in, tz)}: {e.flags.map((f) => FLAGS[f] ?? f).join(', ')} <button className="link" onClick={() => setEdit(e)}>Fix</button></li>)}
      {review.data.punches.map((p) => <li key={p.uid}><b>{p.employee_name}</b>: a {p.action === 'in' ? 'clock-in' : p.action === 'out' ? 'clock-out' : 'break'} saved offline on {day(p.at, tz)} at {time(p.at, tz)} was not used. {words(p.problem)} <Do kind="link" run={async () => { await app.rpc('ta_punch_resolve', { p_uid: p.uid }); await review.reload(); }}>Done</Do></li>)}</ul></section>}
    <div className="stepper"><button className="iconbtn" aria-label="Earlier" onClick={() => setAt(shiftPeriod(period, -1, s.pay_period_type, s.pay_period_anchor).start)}>‹</button><div><b>{dateLabel(period.start, { month: 'short', day: 'numeric' })} to {dateLabel(addDays(period.end, -1), { month: 'short', day: 'numeric' })}</b></div><button className="iconbtn" aria-label="Later" disabled={period.end > localDate(Date.now(), tz)} onClick={() => setAt(period.end)}>›</button></div>
    <State of={all}><State of={people}>{list.some((x) => x.sum.grossCents != null) ? <Private why="This list includes pay. Confirm it is you to see it.">{table}</Private> : table}</State></State>
    {one && <Sheet title={one.p.name} onClose={() => setWho(null)}><Days entries={one.mine} period={period} tz={tz} onEdit={can && (me.role === 'owner' || one.p.uid !== me.uid) ? (e) => { setWho(null); setEdit(e); } : undefined} />{can && (me.role === 'owner' || one.p.uid !== me.uid) && <button className="btn quiet" onClick={() => { setWho(null); setEdit({ employee_uid: one.p.uid, employee_name: one.p.name }); }}>Add an entry</button>}</Sheet>}
    {edit && <EditEntry e={edit} close={() => setEdit(null)} done={reload} />}</Page>;
}
function EditEntry({ e, close, done }: { e: Partial<Entry>; close(): void; done(): Promise<void> }) {
  const app = useApp(), tz = app.me.timezone, now = new Date().toISOString(), start = e.clock_in ?? now, part = (x?: string | null) => (x ? { d: localDate(x, tz), t: localTime(x, tz) } : { d: localDate(start, tz), t: '' });
  const [i, setI] = useState(part(start)), [o, setO] = useState(part(e.clock_out)), [loc, setLoc] = useState(e.location_id ?? app.me.locations[0]?.id ?? ''), [breaks, setBreaks] = useState((e.breaks ?? []).map((b) => ({ s: part(b.start), e: part(b.end) }))), [reason, setReason] = useState(''), [error, setError] = useState('');
  const at = (x: { d: string; t: string }) => new Date(zonedToUtc(x.d, x.t, tz)).toISOString();
  const save = async (remove = false) => { try {
    await app.rpc('ta_entry_edit', { p_uid: e.uid ?? null, p_reason: reason, p_employee: e.employee_uid, p_location: loc, p_delete: remove, p_clock_in: at(i), p_clock_out: o.t ? at(o) : null, p_breaks: breaks.filter((b) => b.s.t && b.e.t).map((b) => ({ start: at(b.s), end: at(b.e) })) });
    app.toast('Saved. The entry shows it was edited.'); close(); await done();
  } catch (x) { setError(words(x)); } };
  return <Sheet title={`${e.uid ? 'Change' : 'Add'} entry for ${e.employee_name}`} onClose={close}><form onSubmit={(x) => { x.preventDefault(); void save(); }}>
    <div className="two"><Field label="Clock in"><input type="date" value={i.d} onChange={(x) => setI({ ...i, d: x.target.value })} required /></Field><Field label="Time"><input type="time" value={i.t} onChange={(x) => setI({ ...i, t: x.target.value })} required /></Field></div>
    <div className="two"><Field label="Clock out"><input type="date" value={o.d} onChange={(x) => setO({ ...o, d: x.target.value })} /></Field><Field label="Time"><input type="time" value={o.t} onChange={(x) => setO({ ...o, t: x.target.value })} /></Field></div>
    {breaks.map((b, n) => <div className="two" key={n}><Field label="Break start"><input type="time" value={b.s.t} onChange={(x) => setBreaks(breaks.map((y, k) => (k === n ? { ...y, s: { d: y.s.d, t: x.target.value } } : y)))} /></Field><Field label="Break end"><input type="time" value={b.e.t} onChange={(x) => setBreaks(breaks.map((y, k) => (k === n ? { ...y, e: { d: y.e.d, t: x.target.value } } : y)))} /></Field></div>)}
    <button type="button" className="link" onClick={() => setBreaks([...breaks, { s: { d: i.d, t: '' }, e: { d: i.d, t: '' } }])}>Add a break</button>
    {!e.uid && app.me.locations.length > 1 && <Field label="Store"><select value={loc} onChange={(x) => setLoc(x.target.value)}>{app.me.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
    <Field label="Reason" hint="Kept with the change. The employee sees that this entry was edited."><input value={reason} onChange={(x) => setReason(x.target.value)} minLength={3} required /></Field>
    {error && <p className="note bad" role="alert">{error}</p>}<button className="btn">Save</button>{e.uid && <button type="button" className="btn danger" onClick={() => void save(true)}>Remove entry</button>}</form></Sheet>;
}
const EVENT = { refund: 'Refund', void: 'Voided sale', no_sale: 'Drawer opened, no sale', cash_drop: 'Cash drop' };
const LABEL = { gross: 'Gross sales', discounts: 'Discounts', net: 'Net sales', tax: 'Tax', total: 'Total', cash: 'Cash', card: 'Card', split: 'Split', online: 'Online', count: 'Sales' };
export function Sales() {
  const app = useApp(), { me } = app, today = localDate(Date.now(), me.timezone), [d, setD] = useState(today), [loc, setLoc] = useState(''), l = useLoad<SalesRow[]>('ta_sales', { p_from: d, p_to: d, p_location: loc || null }, false), s = l.data ? combineSales(l.data) : null, usd = (n: number) => money(Math.round(n * 100));
  const line = (k: string, v: string, strong = false) => <div key={k} className={strong ? 'strong' : ''}><dt>{k}</dt><dd>{v}</dd></div>;
  return <Page title="Sales audit" back><div className="filters"><button className={`chip ${d === today ? 'on' : ''}`} onClick={() => setD(today)}>Today</button><button className={`chip ${d === addDays(today, -1) ? 'on' : ''}`} onClick={() => setD(addDays(today, -1))}>Yesterday</button><input type="date" aria-label="Date" value={d} max={today} onChange={(e) => e.target.value && setD(e.target.value)} />{me.locations.length > 1 && <select aria-label="Store" value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">All stores</option>{me.locations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</div>
    <State of={l} empty={l.data?.length === 0 && 'No register has sent sales for this day.'}>{s && <>
      <p className="small">Last synced {s.synced_at ? ago(s.synced_at, me.timezone) : 'never'}. Read only.</p>
      <section className="card"><dl className="sum">{line('Gross sales', usd(s.totals.gross))}{line('Discounts', `-${usd(s.totals.discounts)}`)}{line('Net sales', usd(s.totals.net), true)}{line('Tax', usd(s.totals.tax))}{line('Total', usd(s.totals.total), true)}{line('Cash', usd(s.totals.cash))}{line('Card', usd(s.totals.card))}{s.totals.split ? line('Split payments', usd(s.totals.split)) : null}{s.totals.online ? line('Online', usd(s.totals.online)) : null}{line('Transactions', String(s.totals.count))}{line('Average sale', usd(s.avg_ticket))}</dl></section>
      <section className="card"><h2>Exceptions</h2><dl className="sum">{line('Refunds', `${s.refunds.count}, ${usd(s.refunds.amount)}`)}{line('Voided sales', `${s.voids.count}, ${usd(s.voids.amount)}`)}{line('Drawer opened, no sale', String(s.no_sales))}{line('Cash drops', `${s.cash_drops.count}, ${usd(s.cash_drops.amount)}`)}</dl>
        {s.events.length > 0 && <ul className="plain">{s.events.map((e, n) => <li key={n}>{time(e.at, me.timezone)} {EVENT[e.kind]}{e.amount ? ` ${usd(e.amount)}` : ''}{e.by ? `, ${e.by}` : ''}{e.note ? `: ${e.note}` : ''}</li>)}</ul>}</section>
      {s.z.length > 0 && <section className="card"><h2>Z reports</h2>{s.z.map((z, n) => <div key={n}><p>{time(z.generated_at, me.timezone)}, total {usd(z.printed.total)}</p>{!z.comparable ? <p className="small">Covers every register of the store, so it is not compared here.</p> : z.differences.length ? <p className="note bad">Does not match the sales on file: {z.differences.map((x) => `${LABEL[x.key]} printed ${x.key === 'count' ? x.printed : usd(x.printed)}, on file ${x.key === 'count' ? x.on_file : usd(x.on_file)}`).join('; ')}</p> : <p className="note good">Matches the sales on file.</p>}</div>)}</section>}
      <section className="card"><h2>By category</h2><dl className="sum">{s.by_category.map((c) => line(`${c.category} (${c.qty})`, usd(c.revenue)))}</dl></section>
      <section className="card"><h2>By hour</h2><dl className="sum">{s.by_hour.map((h) => line(`${dateLabelHour(h.hour)}, ${h.count} sales`, usd(h.revenue)))}</dl></section></>}</State></Page>;
}
const dateLabelHour = (h: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(2020, 0, 1, h)));
