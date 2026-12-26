// Inventory counts for managers: print a sheet, enter what was counted on paper, answer the differences.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { byImpact, byVendor, COUNT_REASONS, countFromCode, countTotals, needsAnswer, reasonLabel, shortId, packAndLoose, type CountItem, type CountResult, type CountStatus } from '../../../src/shared/counts.ts';
import { packLabel, toBaseUnits } from '../../../src/shared/packs.ts';
import { sheetHtml, sheetOf, sheetPdf } from '../../../src/shared/sheet.ts';
import { countKey, withAnswers, withChanges, type Answer, type Change, type CountDetail, type Results } from '../counts';
import { ago, day, Do, Field, Icon, Page, Row, Sheet, State, time, Toggle, useApp, useLoad, words, type App } from '../app';

const STATUS: Record<CountStatus, string> = { generated: 'Printed, not started', counting: 'Being entered', review: 'Needs answers', completed: 'Done', cancelled: 'Cancelled' };
export interface Listed { uid: string; location_id: string; category: string; status: CountStatus; generated_by_name: string | null; generated_at: string; approved_by_name: string | null; total: number; counted: number; off?: number; net_cost?: number }
export const usd = (n: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(n);
const plus = (n: number) => (n > 0 ? `+${n}` : String(n));
/** Hands a file to the phone's share sheet, where it can be printed or saved. A browser downloads it. */
export async function shareBytes(app: App, name: string, data: Uint8Array, type: string): Promise<void> {
  let s = ''; for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192));
  if (await app.native.shareFile(name, btoa(s), type)) return;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data as BlobPart], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
function printHtml(html: string) {
  const f = document.createElement('iframe'); f.title = 'Print'; f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;width:0;height:0;border:0';
  f.onload = () => { const w = f.contentWindow!; w.addEventListener('afterprint', () => setTimeout(() => f.remove(), 500)); w.focus(); w.print(); };
  f.srcdoc = html; document.body.append(f);
}
function SheetButtons({ c }: { c: CountDetail }) {
  const app = useApp(), pages = () => sheetOf(c, app.me.timezone);
  return <div className="buttons">{app.native.platform === 'web' && <Do kind="btn quiet" run={() => printHtml(sheetHtml(pages(), `${c.category} count`))}>Print</Do>}
    <Do kind="btn quiet" run={() => shareBytes(app, `count-${c.category.replace(/[^\w-]+/g, '-').toLowerCase()}-${shortId(c.uid)}.pdf`, sheetPdf(pages()), 'application/pdf')}>{app.native.platform === 'web' ? 'Save as PDF' : 'Print or share PDF'}</Do></div>;
}

export function Counts() {
  const app = useApp(), { me } = app, run = app.can('run_inventory_count'), ok = run || app.can('view_variance'), l = useLoad<Listed[]>(ok ? 'ct_sessions' : null, { p_limit: 60 }), [make, setMake] = useState(false);
  // open counts are kept on the phone, so they can be entered in a back room without a connection
  useEffect(() => { if (run && l.data && !l.old) for (const c of l.data.filter((x) => x.status === 'generated' || x.status === 'counting').slice(0, 8)) void app.outbox.queue(c.uid).then(async (q) => { if (!q.length) await app.store.set(countKey(c.uid), await app.rpc('ct_session', { p_session: c.uid })); }).catch(() => undefined); }, [l.data, l.old]);
  if (!ok) return <Page title="Counts" back><p className="note bad" role="alert">{words(new Error('forbidden'))}</p></Page>;
  return <Page title="Counts" back>
    <div className="buttons"><Do kind="btn" run={async () => { const code = await app.native.scan(); if (!code) return; const uid = countFromCode(code); if (uid) app.go(`/counts/${uid}`); else app.toast('That is not the code of a count sheet.'); }}>Scan a sheet</Do>{run && <button className="btn quiet" onClick={() => setMake(true)}>Generate a sheet</button>}</div>
    <State of={l} empty={l.data?.length === 0 && 'No counts yet. Generate a sheet, count on paper, then enter the numbers here.'}><div className="list">{l.data?.map((c) => <Row key={c.uid} to={`/counts/${c.uid}`} title={c.category}
      sub={[STATUS[c.status], c.status === 'counting' && `${c.counted} of ${c.total} counted`, c.off != null && (c.off ? `${c.off} off, ${usd(c.net_cost ?? 0)}` : 'all match'), me.locations.length > 1 && me.locations.find((x) => x.id === c.location_id)?.name, ago(c.generated_at, me.timezone)].filter(Boolean).join(', ')} />)}</div></State>
    {make && <Generate close={() => setMake(false)} />}</Page>;
}
function Generate({ close }: { close(): void }) {
  const app = useApp(), { me } = app, cats = useLoad<string[]>('ta_categories'), [cat, setCat] = useState(''), [loc, setLoc] = useState(me.open_entry?.location_id || me.locations[0]?.id || ''), [which, setWhich] = useState('all'), [days, setDays] = useState('30'), [sample, setSample] = useState('20'), [c, setC] = useState<CountDetail | null>(null), uid = useMemo(() => crypto.randomUUID(), []);
  useEffect(() => { if (!cat && cats.data?.[0]) setCat(cats.data[0]); }, [cats.data]);
  if (c) return <Sheet title={`${c.category}: ${c.items.length} items`} onClose={() => { close(); app.go(`/counts/${c.uid}`); }}><p>Count {shortId(c.uid)} is ready. Count on paper. Then a manager scans the code on the sheet and enters the numbers.</p>
    {!!c.left_out?.length && <p className="note">Not on the sheet, because their stock is kept per variant: {c.left_out.slice(0, 8).join(', ')}{c.left_out.length > 8 && ` and ${c.left_out.length - 8} more`}.</p>}<SheetButtons c={c} /></Sheet>;
  return <Sheet title="Generate a count sheet" onClose={close}><State of={cats}>
    <Field label="Category"><select value={cat} onChange={(e) => setCat(e.target.value)}>{cats.data?.map((x) => <option key={x}>{x}</option>)}</select></Field>
    {me.locations.length > 1 && <Field label="Store"><select value={loc} onChange={(e) => setLoc(e.target.value)}>{me.locations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
    <Field label="Items"><select value={which} onChange={(e) => setWhich(e.target.value)}><option value="all">All active items</option><option value="in_stock">Only items with stock above zero</option><option value="not_counted">Not counted lately</option><option value="random">A random sample</option></select></Field>
    {which === 'not_counted' && <Field label="Not counted in the last (days)"><input type="number" min="1" max="730" value={days} onChange={(e) => setDays(e.target.value)} /></Field>}{which === 'random' && <Field label="How many items"><input type="number" min="1" max="500" value={sample} onChange={(e) => setSample(e.target.value)} /></Field>}
    <p className="small">Sorted by vendor, then item name. The sheet uses the stock of this moment.</p>
    <Do disabled={!cat} run={async () => { const d = await app.rpc<CountDetail>('ct_generate', { p_session: uid, p_location: loc, p_category: cat, p_options: { which, ...(which === 'not_counted' ? { days: Number(days) || 30 } : which === 'random' ? { sample: Number(sample) || 20 } : {}) } }); setC(d); }}>Generate</Do></State></Sheet>;
}

export function Count({ uid }: { uid: string }) {
  const app = useApp(), ok = app.can('run_inventory_count') || app.can('view_variance') || app.can('approve_count'), l = useLoad<CountDetail>(ok ? 'ct_session' : null, { p_session: uid }), [wait, setWait] = useState<Change[] | null>(null);
  const refresh = useCallback(async () => setWait(await app.outbox.queue(uid)), [uid]);
  const before = useRef(app.unsent);
  useEffect(() => { const sent = before.current > 0 && !app.unsent; before.current = app.unsent; void (sent ? l.reload().then(refresh) : refresh()); }, [app.unsent, uid]);          // once everything is sent, show what the server has
  const c = l.data && wait ? withChanges(l.data, wait) : null, reload = async () => { await Promise.all([l.reload(), refresh()]); }, sent = !!l.data && ['review', 'completed'].includes(l.data.status);
  return <Page title={c?.category ?? 'Count'} back><>{!ok ? <p className="note bad" role="alert">{words(new Error('forbidden'))}</p> : <State of={l}>{c && <>
    <p className="small">Count {shortId(uid)}, {day(c.generated_at, app.me.timezone)} {time(c.generated_at, app.me.timezone)}{c.generated_by_name && ` by ${c.generated_by_name}`}. {STATUS[c.status]}.</p>
    {c.status === 'cancelled' ? <p className="note">This count was cancelled. Nothing was changed.</p> : c.status === 'review' && !sent ? <p className="note">Submitted on this phone. The results show up when you are online.</p>
      : sent ? (app.can('view_variance') ? <Review c={c} reload={reload} /> : <p className="note">Submitted. Someone who can see count results has to look at it.</p>)
      : app.can('run_inventory_count') ? <Entry key={uid} c={c} reload={reload} /> : <p className="note">This count is still being entered.</p>}</>}</State>}</></Page>;
}
/** Packs and loose units of one item, or just units. Saves when the number changes. */
function Units({ item, type, value, save }: { item: CountItem; type: 'count' | 'recount'; value: number | null; save(units: number | null): void }) {
  const per = item.pack_units, s = per ? packAndLoose(value, per) : { packs: null, loose: value }, [p, setP] = useState(s.packs?.toString() ?? ''), [l, setL] = useState(s.loose?.toString() ?? ''), last = useRef(value), timer = useRef(0), now = useRef({ p, l }); now.current = { p, l };
  const bad = [p, l].some((x) => x !== '' && !/^\d{1,7}$/.test(x)), done = useRef(() => {});
  done.current = () => { clearTimeout(timer.current); const { p, l } = now.current; if ([p, l].some((x) => x !== '' && !/^\d{1,7}$/.test(x))) return; const units = p === '' && l === '' ? null : toBaseUnits(Number(p || 0), per ?? 1, Number(l || 0)); if (units !== last.current) { last.current = units; save(units); } };
  useEffect(() => () => done.current(), []);
  const field = (v: string, set: (x: string) => void, label: string) => <input inputMode="numeric" enterKeyHint="next" autoComplete="off" data-entry={type} data-item={item.uid} aria-invalid={bad} aria-label={`${type === 'count' ? 'Count' : 'Recount'}, ${item.name}, ${label}`} value={v}
    onChange={(e) => { set(e.target.value.trim()); clearTimeout(timer.current); timer.current = window.setTimeout(() => done.current(), 700); }} onBlur={() => done.current()} onFocus={(e) => e.target.select()}
    onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); done.current(); const all = [...document.querySelectorAll<HTMLInputElement>(`[data-entry=${type}]`)], n = all[all.indexOf(e.currentTarget) + 1]; if (n) n.focus(); else e.currentTarget.blur(); }} />;
  return <div className="units"><span>{type === 'count' ? 'Count' : 'Recount'}</span>{per && <>{field(p, setP, packLabel({ name: item.pack_name!, units_per_pack: per }))}<small>× {per} +</small></>}{field(l, setL, per ? 'loose units' : 'units')}</div>;
}
function Entry({ c, reload }: { c: CountDetail; reload(): Promise<void> }) {
  const app = useApp(), [items, setItems] = useState(c.items), [state, setState] = useState(''), [add, setAdd] = useState<string | null>(null), [sure, setSure] = useState<'submit' | 'cancel' | null>(null), busy = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => setItems((old) => [...old, ...c.items.filter((i) => !old.some((o) => o.uid === i.uid))]), [c.items.length]);
  const change = (x: Change) => { const p = busy.current.catch(() => undefined).then(() => app.outbox.add(x)).then((sent) => { setState(sent ? 'Saved.' : 'Saved on this phone. It is sent when you are online.'); }, (e) => { setState(''); app.toast(words(e)); throw e; }).finally(() => void app.syncCounts()); busy.current = p; p.catch(() => undefined); return p; };
  const save = (i: CountItem, type: 'count' | 'recount', units: number | null) => { setItems((all) => all.map((x) => (x.uid === i.uid ? { ...x, [type]: units } : x))); setState('Saving'); void change({ fn: 'ct_entry', args: { p_session: c.uid, p_entries: [{ uid: crypto.randomUUID(), item: i.uid, type, units, at: new Date().toISOString() }] } }).catch(() => undefined); };
  const jump = (i: CountItem) => { const el = document.querySelector<HTMLInputElement>(`[data-item="${i.uid}"][data-entry=${i.count == null ? 'count' : 'recount'}]`); el?.scrollIntoView({ block: 'center' }); el?.focus(); };
  const sorted = [...items].sort((a, b) => a.sort_index - b.sort_index), groups = byVendor(sorted.filter((i) => !i.write_in)), extra = sorted.filter((i) => i.write_in), left = items.filter((i) => i.count == null && i.recount == null).length;
  const block = (title: string, list: CountItem[]) => <section key={title} className="stack"><h2>{title}</h2><div className="list long">{list.map((i) => <div className="row counted" key={i.uid}><div className="row-main"><b>{i.name}</b>{i.placeholder && <small>New item, to finish later</small>}</div><Units item={i} type="count" value={i.count} save={(u) => save(i, 'count', u)} /><Units item={i} type="recount" value={i.recount} save={(u) => save(i, 'recount', u)} /></div>)}</div></section>;
  const submit = async () => { (document.activeElement as HTMLElement | null)?.blur(); await busy.current; await change({ fn: 'ct_submit', args: { p_session: c.uid } }); setSure(null); await reload(); };
  return <><div className="entrybar"><p role="status">{items.length - left} of {items.length} counted. {state}</p><Do kind="btn quiet small-btn" run={async () => { const code = await app.native.scan(); if (!code) return; const i = items.find((x) => (x.codes ?? [x.barcode]).includes(code)); if (i) setTimeout(() => jump(i), 60); else setAdd(code); }}>Scan an item</Do></div>
    {groups.map((g) => block(`Vendor: ${g.name ?? 'Unassigned'}`, g.items))}{extra.length > 0 && block('Written in by hand', extra)}
    <button className="btn quiet" onClick={() => setAdd('')}>Add an item that is not on the sheet</button>
    <Do run={async () => { (document.activeElement as HTMLElement | null)?.blur(); if (left) setSure('submit'); else await submit(); }}>Submit for review</Do><SheetButtons c={c} /><button className="btn danger" onClick={() => setSure('cancel')}>Cancel count</button>
    {add != null && <AddItem c={c} code={add} close={() => setAdd(null)} pick={async (code, name) => { const on = items.find((i) => code && i.barcode === code); if (on) { setAdd(null); setTimeout(() => jump(on), 60); return; }
      await change({ fn: 'ct_add_item', args: { p_session: c.uid, p_item: crypto.randomUUID(), p_barcode: code, p_name: name } }); setAdd(null); await reload(); }} />}
    {sure === 'submit' && <Sheet title="Submit this count?" onClose={() => setSure(null)}><p>{left} of {items.length} items have no count. They are left alone: their stock does not change.</p><Do run={submit}>Submit</Do></Sheet>}
    {sure === 'cancel' && <Sheet title="Cancel this count?" onClose={() => setSure(null)}><p>No stock is changed. A cancelled count cannot be opened again.</p><Do kind="btn danger" run={async () => { await app.rpc('ct_cancel', { p_session: c.uid }); setSure(null); await reload(); }}>Cancel the count</Do></Sheet>}</>;
}
function AddItem({ c, code, close, pick }: { c: CountDetail; code: string; close(): void; pick(code: string | null, name: string | null): Promise<void> }) {
  const app = useApp(), [q, setQ] = useState(code), [term, setTerm] = useState(code), [name, setName] = useState(''), l = useLoad<{ barcode: string; name: string }[]>(term.length > 1 && app.can('view_inventory') ? 'ta_inventory' : null, { p_location: c.location_id, p_search: term, p_limit: 6 }, false);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  return <Sheet title="Add an item" onClose={close}><Field label="Name or barcode"><input value={q} autoCapitalize="none" onChange={(e) => setQ(e.target.value)} /></Field>
    <div className="list">{l.data?.map((i) => <Row key={i.barcode} title={i.name} sub={i.barcode} onClick={() => void pick(i.barcode, i.name).catch(() => undefined)} />)}</div>{l.data?.length === 0 && <p className="small">Nothing found.</p>}
    <Field label="Name of the new item" hint="Only when it is not in the list. It is marked to be finished later."><input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
    <Do kind="btn quiet" disabled={!name.trim()} run={() => pick(/^\S*\d\S*$/.test(q.trim()) ? q.trim() : null, name.trim()).catch(() => undefined)}>Add as new item</Do></Sheet>;
}

function Review({ c, reload }: { c: CountDetail; reload(): Promise<void> }) {
  const app = useApp(), l = useLoad<Results>('ct_results', { p_session: c.uid }), [wait, setWait] = useState<Change[]>([]), [all, setAll] = useState(false), [one, setOne] = useState<CountResult | null>(null), [bulk, setBulk] = useState<'yes' | 'no' | null>(null), can = app.can('approve_count');
  const waiting = async () => setWait(await app.outbox.queue(c.uid)); const before = useRef(app.unsent); useEffect(() => { const sent = before.current > 0 && !app.unsent; before.current = app.unsent; void (sent ? l.reload().then(waiting) : waiting()); }, [app.unsent]);
  const r = l.data ? withAnswers(l.data, wait) : null, t = r && countTotals(r.items), open = r?.items.filter(needsAnswer) ?? [];
  const answer = async (list: Pick<Answer, 'item' | 'reason' | 'note'>[], a: 'yes' | 'no') => { const sent = await app.outbox.add({ fn: 'ct_answer', args: { p_session: c.uid, p_answers: list.map((x) => ({ ...x, uid: crypto.randomUUID(), answer: a, at: new Date().toISOString() })) } }); await app.syncCounts(); await waiting(); setOne(null); setBulk(null); app.toast(sent ? (a === 'yes' ? 'Inventory is updated.' : 'Left as it was.') : 'Saved on this phone. It is sent when you are online.'); if (sent) await Promise.all([l.reload(), reload()]); };
  const line = (k: string, v: string) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>, said = (i: CountResult) => (i.answer === 'yes' ? 'Updated' : i.answer === 'no' ? 'Not changed' : i.superseded ? 'A newer count was used' : i.difference ? (can ? 'Answer' : 'Waiting') : 'Matches');
  const groups = (key: 'vendor' | 'category', none: string) => { const m = new Map<string, CountResult[]>(); for (const i of r!.items) m.set(i[key] || none, [...(m.get(i[key] || none) ?? []), i]); return [...m].map(([k, v]) => { const x = countTotals(v); return line(k, `${plus(x.net)}, ${usd(x.net_cost)}`); }); };
  return <State of={l}>{r && t && <>{r.approved_by_name && r.approved_at && <p className="small">Finished by {r.approved_by_name}, {day(r.approved_at, app.me.timezone)} {time(r.approved_at, app.me.timezone)}.</p>}
    <section className="card"><h2>{t.off ? `${t.off} of ${t.items} counted items are off` : 'Every counted item matches'}</h2><dl className="sum">{line('Units counted', String(t.counted))}{line('Units expected', String(t.expected))}{line('Net', `${plus(t.net)}, ${usd(t.net_cost)}`)}{line('Short', `${t.short}, ${usd(t.short_cost)}`)}{line('Over', `${t.over}, ${usd(t.over_cost)}`)}</dl>
      {r.not_counted > 0 && <p className="small">{r.not_counted} {r.not_counted === 1 ? 'item was' : 'items were'} not counted. Their stock stays as it is.</p>}</section>
    {open.length > 0 && can && <section className="stack"><h2>Update system inventory to the counted number?</h2><div className="buttons"><button className="btn quiet" onClick={() => setBulk('yes')}>Yes to all {open.length}</button><button className="btn quiet" onClick={() => setBulk('no')}>No to all {open.length}</button></div></section>}
    <Toggle label="Show all items" value={all} onChange={setAll} />
    <div className="list long">{byImpact(all ? r.items : r.items.filter((i) => i.difference || i.answer)).map((i) => <Row key={i.uid} title={i.name} sub={`${i.vendor ?? 'Unassigned'}. Expected ${i.expected}, counted ${i.counted}${i.difference ? `. ${usd(i.difference * i.unit_cost)} at cost, ${usd(i.difference * i.unit_price)} at retail` : ''}`} end={<span className="result"><b>{plus(i.difference)}</b><small>{said(i)}</small></span>} onClick={needsAnswer(i) && can ? () => setOne(i) : undefined} />)}</div>
    <section className="card"><h2>By vendor</h2><dl className="sum">{groups('vendor', 'Unassigned')}</dl></section><section className="card"><h2>By category</h2><dl className="sum">{groups('category', 'Uncategorized')}</dl></section>
    {one && <OneAnswer i={one} c={c} reasons={r.reasons} close={() => setOne(null)} answer={(a, reason, note) => answer([{ item: one.uid, reason, note }], a)} recounted={async () => { setOne(null); await waiting(); await l.reload(); }} />}
    {bulk && <Sheet title={bulk === 'yes' ? `Update ${open.length} items?` : `Leave ${open.length} items as they are?`} onClose={() => setBulk(null)}><p>{bulk === 'yes' ? `Stock is set to the counted number for each item. Net change ${plus(countTotals(open).net)} units, ${usd(countTotals(open).net_cost)} at cost.` : 'Stock does not change. Each item is logged as reviewed.'}</p>
      <Do run={() => answer(open.map((i) => ({ item: i.uid, reason: null, note: null })), bulk)}>{bulk === 'yes' ? 'Yes to all' : 'No to all'}</Do></Sheet>}</>}</State>;
}
function OneAnswer({ i, c, reasons, close, answer, recounted }: { i: CountResult; c: CountDetail; reasons: string[] | null; close(): void; answer(a: 'yes' | 'no', reason: string, note: string | null): Promise<void>; recounted(): Promise<void> }) {
  const app = useApp(), [reason, setReason] = useState('count_correction'), [note, setNote] = useState(''), [again, setAgain] = useState(false), units = useRef<number | null>(null);
  const list = [...COUNT_REASONS.map((x) => x[0]).filter((k) => k === 'count_correction' || !reasons || reasons.includes(k)), ...(reasons ?? []).filter((x) => !COUNT_REASONS.some((r) => r[0] === x))];
  return <Sheet title={i.name} onClose={close}><p>Expected {i.expected}, counted {i.counted}. Difference {plus(i.difference)}, {usd(i.difference * i.unit_cost)} at cost.{i.recount != null && ` First count ${i.count ?? 'empty'}, recount ${i.recount}.`}</p>
    {again ? <><div className="list"><div className="row counted"><Units item={i} type="recount" value={null} save={(u) => { units.current = u; }} /></div></div><Do run={async () => { (document.activeElement as HTMLElement | null)?.blur(); if (units.current == null) throw new Error('units_invalid'); if (!(await app.outbox.add({ fn: 'ct_entry', args: { p_session: c.uid, p_entries: [{ uid: crypto.randomUUID(), item: i.uid, type: 'recount', units: units.current, at: new Date().toISOString() }] } }))) app.toast('Saved on this phone. It is sent when you are online.'); await app.syncCounts(); await recounted(); }}>Save recount</Do></>
      : <><h3>Update system inventory to the counted number?</h3><Field label="Reason (optional)"><select value={reason} onChange={(e) => setReason(e.target.value)}>{list.map((k) => <option key={k} value={k}>{reasonLabel(k)}</option>)}</select></Field><Field label="Note (optional)"><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="buttons"><Do run={() => answer('yes', reason, note.trim() || null)}>Yes, set to {i.counted}</Do><Do kind="btn quiet" run={() => answer('no', reason, note.trim() || null)}>No, leave it</Do></div>{app.can('run_inventory_count') && <button className="link" onClick={() => setAgain(true)}>Recount this item</button>}</>}</Sheet>;
}
