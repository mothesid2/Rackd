import { useEffect, useRef, useState } from 'react';
import { ago, day, Do, Field, Page, Private, Row, State, Toggle, useApp, useLoad, words, KEYS } from '../app';
import { turnOnPush } from './time';
import { planReminders, type Shift } from './schedule';

interface Note { id: string; topic: string; title: string; body: string; link: string | null; created_at: string; read_at: string | null }
export function More() {
  const app = useApp(), n = useLoad<Note[]>('ta_inbox', { p_limit: 100 }), lead = app.me.role !== 'employee', unread = n.data?.filter((x) => !x.read_at).length ?? 0;
  useEffect(() => { if (n.data) app.setUnread(unread); }, [unread, n.data]);
  return <Page title="More"><p className="who"><b>{app.me.name}</b><small>{app.me.role === 'owner' ? 'Owner' : app.me.role === 'manager' ? 'Manager' : 'Employee'}</small></p>
    <div className="list"><Row to="/inbox" title="Inbox" sub={unread ? `${unread} unread` : 'Nothing new'} /><Row to="/documents" title="Tax documents" sub="W-2 and 1099 forms from your employer" /></div>
    {(lead || app.can('view_sales_audit') || app.can('clock_others')) && <div className="list">{(lead || app.can('clock_others')) && <Row to="/people" title="People" sub="Clock in, invites and app access" />}{(app.can('edit_time_entries') || app.can('clock_others') || app.can('view_pay_rates')) && <Row to="/hours" title="Team hours" />}{app.can('view_sales_audit') && <Row to="/sales" title="Sales audit" />}</div>}
    {(app.can('run_inventory_count') || app.can('view_variance') || app.can('view_shrink')) && <div className="list">{(app.can('run_inventory_count') || app.can('view_variance')) && <Row to="/counts" title="Counts" sub="Print a sheet, enter a count" />}{app.can('view_shrink') && <Row to="/shrink" title="Shrink" sub="What is missing, by category and vendor" />}</div>}
    <div className="list"><Row to="/settings" title="Settings" /></div></Page>;
}
export function Inbox() {
  const app = useApp(), n = useLoad<Note[]>('ta_inbox', { p_limit: 100 });
  const read = async () => { await app.rpc('ta_inbox_read'); app.setUnread(0); await n.reload(); };
  return <Page title="Inbox" back action={n.data?.some((x) => !x.read_at) && <Do kind="link" run={read}>Mark all read</Do>}><State of={n} empty={n.data?.length === 0 && 'No messages yet. Schedule changes, stock alerts and replies show up here.'}><div className="list">{n.data?.map((x) => <Row key={x.id} title={<>{!x.read_at && <span className="dot inline"><span className="sr">Unread</span></span>}{x.title}</>} sub={`${x.body} · ${ago(x.created_at, app.me.timezone)}`} onClick={() => { if (!x.read_at) void app.rpc('ta_inbox_read', { p_id: x.id }).then(() => n.reload()).catch(() => undefined); if (x.link) app.go(x.link); }} />)}</div></State></Page>;
}
interface Doc { id: string; year: number; type: 'w2' | '1099'; uploaded_at: string }
export function Documents() {
  const app = useApp(), d = useLoad<Doc[]>('ta_docs', {}, false);
  return <Page title="Tax documents" back><p className="small">Your employer adds these forms. They are for viewing only and are not kept on this phone. Every time one is opened, it is logged.</p><State of={d} empty={d.data?.length === 0 && 'No documents yet.'}><div className="list">{d.data?.map((x) => <Row key={x.id} to={`/documents/${x.id}?name=${x.type === 'w2' ? 'W-2' : '1099'}%20${x.year}`} title={`${x.type === 'w2' ? 'W-2' : '1099'} for ${x.year}`} sub={`View only, added ${day(x.uploaded_at, app.me.timezone)}`} />)}</div></State></Page>;
}
export function Document({ id, name }: { id: string; name: string }) { return <Page title={name} back><Private why="Tax documents are private, so we check it is really you."><Pdf id={id} name={name} /></Private></Page>; }
function Pdf({ id, name }: { id: string; name: string }) {
  const app = useApp(), box = useRef<HTMLDivElement>(null), [state, setState] = useState('Opening the document'), bytes = useRef<Uint8Array | null>(null), [ready, setReady] = useState(false);
  useEffect(() => { let on = true; void (async () => { try {
    const { url } = await app.session.call<{ url: string }>('open_doc', { id }), res = await fetch(url); if (!res.ok) throw new Error('offline');
    bytes.current = new Uint8Array(await res.arrayBuffer());
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.js';
    const pdf = await pdfjs.getDocument({ data: bytes.current.slice(), isEvalSupported: false } as Parameters<typeof pdfjs.getDocument>[0]).promise, width = box.current!.clientWidth, scale = Math.min(3, devicePixelRatio * 1.5);
    for (let i = 1; i <= pdf.numPages && on; i++) {
      const page = await pdf.getPage(i), v = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * scale }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
      const text = (await page.getTextContent()).items.map((t) => ('str' in t ? t.str : '')).join(' '); c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Page ${i}. ${text}`);
      await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: v }).promise; if (on) box.current?.append(c);
    }
    if (on) { setState(''); setReady(true); }
  } catch (e) { if (on) setState(words(e)); } })(); return () => { on = false; bytes.current = null; }; }, [id]);
  const share = async () => { let s = ''; const b = bytes.current; if (!b) return; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); if (!(await app.native.shareFile(`${name}.pdf`, btoa(s), 'application/pdf'))) app.toast('Sharing is not available on this device.'); };
  return <>{state && <p className="note" role="status">{state}</p>}<div ref={box} className="pdf" />{ready && app.me.settings.doc_sharing && <Do kind="btn quiet wide" run={share}>Share</Do>}</>;
}
interface Prefs { push_shifts: boolean; push_feed: boolean; alert_low: boolean; alert_zero: boolean; digest: boolean; quiet_start: string; quiet_end: string }
export function Settings() {
  const app = useApp(), p = useLoad<Prefs>('ta_prefs', { p_patch: null }), blocks = useLoad<{ uid: string; name: string }[]>('ta_block', {}, false), [perm, setPerm] = useState(''), [on, setOn] = useState(false), [remind, setRemind] = useState(false), [pw, setPw] = useState({ old: '', next: '' });
  const look = async () => { setPerm(await app.native.push.permission().catch(() => 'unavailable')); setOn(!!(await app.store.get('push'))); setRemind(!!(await app.store.get('reminders'))); };
  useEffect(() => { void look(); }, []);
  const set = (patch: Partial<Prefs>) => { p.set({ ...p.data!, ...patch }); void app.rpc<Prefs>('ta_prefs', { p_patch: patch }).then(p.set).catch((e) => { app.toast(words(e)); void p.reload(); }); }, v = p.data;
  const stock = KEYS.has('view_inventory') && app.can('view_inventory');
  return <Page title="Settings" back>
    <section className="card"><h2>Notifications</h2>{perm === 'unavailable' ? <p>{/iPhone|iPad/.test(navigator.userAgent) ? 'To get notifications here, add this page to your Home Screen from the Share menu and open it from there.' : 'This device cannot show notifications.'} Everything is still in your inbox.</p> : perm === 'denied' ? <p>Notifications are off for this app. You can turn them on in your phone settings. Everything is still in your inbox.</p> :
      <Toggle label="Notifications on this device" value={on && perm === 'granted'} onChange={(x) => void (async () => { if (x) await turnOnPush(app); else { const t = await app.store.get('push'); if (t) await app.rpc('ta_device_remove', { p_token: t }); await app.native.push.unregister(); await app.store.del('push'); } await look(); })().catch((e) => app.toast(words(e)))} />}
      {app.native.platform !== 'web' && <Toggle label="Remind me an hour before my shift" value={remind} onChange={(x) => void (async () => { if (x) { await app.store.set('reminders', true); const now = new Date(), end = new Date(Date.now() + 14 * 86_400_000); if (!(await app.native.reminders.set([]))) { await app.store.del('reminders'); app.toast('Notifications are off in your phone settings.'); } else await planReminders(app, (await app.rpc<{ shifts: Shift[] }>('ta_schedule', { p_start: now, p_end: end })).shifts); } else { await app.store.del('reminders'); await app.native.reminders.clear(); } await look(); })().catch((e) => app.toast(words(e)))} />}
      <State of={p}>{v && <><Toggle label="Shifts and trades" value={v.push_shifts} onChange={(x) => set({ push_shifts: x })} /><Toggle label="Team posts and replies" value={v.push_feed} onChange={(x) => set({ push_feed: x })} />
        {stock && <><Toggle label="Low stock" value={v.alert_low} onChange={(x) => set({ alert_low: x })} /><Toggle label="Out of stock" value={v.alert_zero} onChange={(x) => set({ alert_zero: x })} /><Toggle label="Daily stock summary" value={v.digest} onChange={(x) => set({ digest: x })} /></>}
        <div className="two"><Field label="Quiet from"><input type="time" value={v.quiet_start.slice(0, 5)} onChange={(e) => e.target.value && set({ quiet_start: e.target.value })} /></Field><Field label="Quiet until"><input type="time" value={v.quiet_end.slice(0, 5)} onChange={(e) => e.target.value && set({ quiet_end: e.target.value })} /></Field></div><p className="small">Notifications in quiet hours wait until they end.</p></>}</State></section>
    {!!blocks.data?.length && <section className="card"><h2>Blocked people</h2>{blocks.data.map((b) => <div className="row" key={b.uid}><span className="row-main"><b>{b.name}</b></span><Do kind="link" run={async () => { await app.rpc('ta_block', { p_employee: b.uid, p_blocked: false }); await blocks.reload(); }}>Unblock</Do></div>)}</section>}
    <section className="card"><h2>Password</h2><Field label="Current password"><input type="password" autoComplete="current-password" value={pw.old} onChange={(e) => setPw({ ...pw, old: e.target.value })} /></Field><Field label="New password" hint="At least 10 characters. Your other devices are signed out."><input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field><Do kind="btn quiet" disabled={!pw.old || pw.next.length < 10} run={async () => { await app.session.changePassword(pw.old, pw.next); setPw({ old: '', next: '' }); app.toast('Password changed.'); }}>Change password</Do></section>
    <section className="card"><h2>Help and privacy</h2><div className="links"><a href={`mailto:${app.cfg.supportEmail}`}>Contact support</a><a href={app.cfg.privacyUrl} target="_blank" rel="noreferrer">Privacy policy</a><a href={app.cfg.termsUrl} target="_blank" rel="noreferrer">Terms</a></div></section>
    <div className="list"><Row title="Sign out" onClick={() => void (async () => { if ((await app.clock.queue()).length && !confirm('A clock event is still waiting to be sent. Signing out deletes it. Sign out anyway?')) return; if ((await app.outbox.queue()).length && !confirm('Count changes are still waiting to be sent. Signing out deletes them. Sign out anyway?')) return; await app.signOut(); })()} /><Row to="/settings/delete" title="Delete account" /></div></Page>;
}
export function DeleteAccount() {
  const app = useApp(), [pw, setPw] = useState(''), [sure, setSure] = useState(false), y = app.me.settings.retention_years;
  return <Page title="Delete account" back><section className="card"><h2>What is removed</h2><ul><li>Your sign-in, email address and password</li><li>Your devices, notification settings and inbox</li><li>Your posts, photos and messages in the team feed</li></ul>
    <h2>What your employer keeps</h2><p>Time entries, pay details and tax documents are business records. Your employer keeps them for {y} years after you leave. After that they can be deleted. Ask your employer, or write to <a href={`mailto:${app.cfg.supportEmail}`}>{app.cfg.supportEmail}</a>, about those records.</p>
    <p>This cannot be undone. To use the app again you would need a new invite.</p><Field label="Password"><input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field><Toggle label="I understand my account will be deleted" value={sure} onChange={setSure} />
    <Do kind="btn danger" disabled={!sure || !pw} run={async () => { await app.session.call('delete_account', { password: pw }); app.toast('Your account is deleted.'); await app.signOut(); }}>Delete my account</Do></section></Page>;
}
