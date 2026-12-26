import { useEffect, useRef, useState } from 'react';
import { ago, Do, Field, Icon, Page, Row, Sheet, State, Toggle, useApp, useLoad, words } from '../app';
import type { Person } from './schedule';

interface Channel { id: string; kind: string; name: string; muted: boolean; can_post: boolean; last_at: string | null }
interface Post { id: string; author_uid: string | null; author_name: string; body: string; has_photo: boolean; is_pinned: boolean; needs_ack: boolean; created_at: string; hidden: boolean; mine: boolean | null; acked: boolean; acks: number; replies: number }

export function Channels() {
  const app = useApp(), c = useLoad<Channel[]>('ta_feed_channels'), [pick, setPick] = useState(false), lead = app.me.role !== 'employee';
  return <Page title="Team"><State of={c}><div className="list">{c.data?.map((x) => <Row key={x.id} to={`/feed/${x.id}`} title={x.name} sub={[x.last_at ? `Last post ${ago(x.last_at, app.me.timezone)}` : 'No posts yet', x.muted && 'Muted'].filter(Boolean).join(', ')} />)}</div></State>
    {app.me.settings.dms_enabled && <button className="btn quiet wide" onClick={() => setPick(true)}>New direct message</button>}
    {lead && <div className="list"><Row to="/feed/reports" title="Reported posts" sub="Review what the team reported" /></div>}
    {pick && <PickPerson close={() => setPick(false)} />}</Page>;
}
function PickPerson({ close }: { close(): void }) {
  const app = useApp(), p = useLoad<Person[]>('ta_people', {}, false);
  return <Sheet title="Message a coworker" onClose={close}><State of={p}><div className="list">{p.data?.filter((x) => x.uid !== app.me.uid && x.active !== false).map((x) => <Row key={x.uid} title={x.name} onClick={() => void app.rpc<string>('ta_dm_open', { p_other: x.uid }).then((id) => { close(); app.go(`/feed/${id}`); }).catch((e) => app.toast(words(e)))} />)}</div></State></Sheet>;
}
/** Short-lived picture links, asked for once per batch of posts. */
function usePhotos(posts: Post[] | null) {
  const app = useApp(), [urls, setUrls] = useState<Record<string, string>>({}), want = (posts ?? []).filter((p) => p.has_photo && !urls[p.id]).map((p) => p.id).join();
  useEffect(() => { if (want) void app.session.call<Record<string, string>>('photos', { posts: want.split(',') }).then((u) => setUrls((o) => ({ ...o, ...u }))).catch(() => undefined); }, [want]);
  return urls;
}
export function Feed({ id }: { id: string }) {
  const app = useApp(), channels = useLoad<Channel[]>('ta_feed_channels'), feed = useLoad<Post[]>('ta_feed', { p_channel: id }), [more, setMore] = useState<Post[]>([]), [end, setEnd] = useState(false), [thread, setThread] = useState<Post | null>(null);
  const ch = channels.data?.find((c) => c.id === id), posts = [...(feed.data ?? []), ...more], photos = usePhotos(posts);
  const reload = async () => { setMore([]); setEnd(false); await feed.reload(); };
  const older = async () => { const last = posts.filter((p) => !p.is_pinned || more.includes(p)).at(-1) ?? posts.at(-1); if (!last) return; const next = await app.rpc<Post[]>('ta_feed', { p_channel: id, p_before: last.created_at }); const seen = new Set(posts.map((p) => p.id)); setMore([...more, ...next.filter((p) => !seen.has(p.id))]); if (next.length < 30) setEnd(true); };
  return <Page title={ch?.name ?? 'Team'} back action={ch && ch.kind !== 'dm' && <Do kind="link" run={async () => { await app.rpc('ta_feed_mute', { p_channel: id, p_muted: !ch.muted }); await channels.reload(); }}>{ch.muted ? 'Unmute' : 'Mute'}</Do>}>
    {ch?.can_post && <Compose channel={ch} done={reload} />}
    <State of={feed} empty={feed.data?.length === 0 && 'Nothing here yet.'}>{posts.map((p) => <PostCard key={p.id} p={p} channel={ch} photo={photos[p.id]} open={() => setThread(p)} done={reload} />)}{(feed.data?.length ?? 0) >= 30 && !end && <Do kind="btn quiet wide" run={older}>Older posts</Do>}</State>
    {thread && <Thread p={thread} channel={id} kind={ch} photo={photos[thread.id]} close={() => { setThread(null); void reload(); }} />}
  </Page>;
}
function Compose({ channel, parent, done }: { channel: Channel | { id: string; kind: string }; parent?: string; done(): Promise<void> }) {
  const app = useApp(), [text, setText] = useState(''), [photo, setPhoto] = useState<string | null>(null), [pin, setPin] = useState(false), [ack, setAck] = useState(false), id = useRef(crypto.randomUUID()), path = useRef<string | null>(null);
  const attach = async (from: 'camera' | 'library') => { path.current = null; const p = await app.native.pickPhoto(from); if (p) setPhoto(p); };
  return <section className="compose"><textarea aria-label={parent ? 'Your reply' : 'Write a post'} placeholder={parent ? 'Reply' : channel.kind === 'dm' ? 'Write a message' : 'Write a post'} rows={parent ? 1 : 2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
    {photo && <div className="preview"><img src={`data:image/jpeg;base64,${photo}`} alt="Photo to post" /><button className="link" onClick={() => setPhoto(null)}>Remove photo</button></div>}
    {!parent && channel.kind !== 'dm' && (text || photo) && <><Toggle label="Pin to the top" value={pin} onChange={setPin} /><Toggle label="Ask everyone to confirm they read it" value={ack} onChange={setAck} /></>}
    <div className="buttons">{!parent && <><Do kind="btn quiet" run={() => attach('library')}>Add photo</Do>{app.native.platform !== 'web' && <Do kind="btn quiet" run={() => attach('camera')}>Take photo</Do>}</>}
      <Do disabled={!text.trim() && !photo} run={async () => {
        if (photo && !path.current) path.current = (await app.session.call<{ path: string }>('upload_photo', { file: photo })).path;
        await app.rpc('ta_feed_post', { p_channel: channel.id, p_body: text, p_parent: parent ?? null, p_photo: photo ? path.current : null, p_pin: pin, p_ack: ack, p_id: id.current });
        id.current = crypto.randomUUID(); path.current = null; setText(''); setPhoto(null); setPin(false); setAck(false); await done();
      }}>{parent ? 'Reply' : channel.kind === 'dm' ? 'Send' : 'Post'}</Do></div></section>;
}
function PostCard({ p, channel, photo, open, done, reply }: { p: Post; channel?: Channel; photo?: string; open?(): void; done(): Promise<void>; reply?: boolean }) {
  const app = useApp(), [menu, setMenu] = useState(false), [why, setWhy] = useState<string | null>(null), lead = app.me.role !== 'employee';
  const act = (action: string, say: string, reason?: string) => async () => { await app.rpc('ta_feed_action', { p_post: p.id, p_action: action, p_reason: reason ?? null }); setMenu(false); setWhy(null); app.toast(say); await done(); };
  return <article className={`post ${p.hidden ? 'hidden-post' : ''}`}><header><b>{p.author_name}</b><small>{ago(p.created_at, app.me.timezone)}{p.is_pinned && ', pinned'}{p.hidden && ', hidden from the team'}</small><button className="iconbtn" aria-label={`Options for the post by ${p.author_name}`} onClick={() => setMenu(true)}><Icon name="more" /></button></header>
    {p.body && <p className="body">{p.body}</p>}{p.has_photo && (photo ? <img className="photo" src={photo} alt={`Photo from ${p.author_name}`} loading="lazy" /> : <div className="photo wait" />)}
    {!reply && <footer>{p.needs_ack && (p.acked || p.mine ? <span className="tag">{p.mine ? `${p.acks} confirmed` : 'You confirmed this'}</span> : <Do kind="btn small-btn" run={act('ack', 'Thanks, noted.')}>I have read this</Do>)}{open && <button className="link" onClick={open}>{p.replies ? `${p.replies} ${p.replies === 1 ? 'reply' : 'replies'}` : 'Reply'}</button>}</footer>}
    {menu && <Sheet title="Post options" onClose={() => { setMenu(false); setWhy(null); }}><div className="stack">
      {!p.mine && (why === null ? <button className="btn quiet" onClick={() => setWhy('')}>Report this post</button> : <><Field label="What is wrong with it?"><input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></Field><Do run={act('report', 'Thanks. A manager will review it.', why)}>Send report</Do></>)}
      {!p.mine && p.author_uid && <Do kind="btn quiet" run={async () => { await app.rpc('ta_block', { p_employee: p.author_uid }); setMenu(false); app.toast(`You will not see posts from ${p.author_name}. Undo this in Settings.`); await done(); }}>Block {p.author_name}</Do>}
      {!reply && channel && channel.kind !== 'dm' && app.can('post_to_feed') && <Do kind="btn quiet" run={act(p.is_pinned ? 'unpin' : 'pin', p.is_pinned ? 'Unpinned.' : 'Pinned.')}>{p.is_pinned ? 'Unpin' : 'Pin to the top'}</Do>}
      {lead && <Do kind="btn quiet" run={act(p.hidden ? 'unhide' : 'hide', p.hidden ? 'Visible again.' : 'Hidden from the team.')}>{p.hidden ? 'Show again' : 'Hide from the team'}</Do>}
      {(p.mine || lead) && <Do kind="btn danger" run={act('delete', 'Deleted.')}>Delete</Do>}
      <p className="small">Problem with a post or a person? Write to <a href={`mailto:${app.cfg.supportEmail}`}>{app.cfg.supportEmail}</a>.</p></div></Sheet>}
  </article>;
}
function Thread({ p, channel, kind, photo, close }: { p: Post; channel: string; kind?: Channel; photo?: string; close(): void }) {
  const r = useLoad<Post[]>('ta_feed', { p_channel: channel, p_parent: p.id, p_limit: 100 });
  return <Sheet title="Replies" onClose={close}><PostCard p={p} channel={kind} photo={photo} reply done={async () => close()} /><State of={r} empty={r.data?.length === 0 && 'No replies yet.'}>{r.data?.map((x) => <PostCard key={x.id} p={x} reply done={r.reload} />)}</State><Compose channel={{ id: channel, kind: kind?.kind ?? 'general' }} parent={p.id} done={r.reload} /></Sheet>;
}
export function Reports() {
  const app = useApp(), r = useLoad<{ post_id: string; author_name: string; body: string; hidden: boolean; reasons: string[]; at: string }[]>('ta_feed_reports', {}, false);
  const act = (id: string, a: string | null) => async () => { if (a) await app.rpc('ta_feed_action', { p_post: id, p_action: a }); else await app.rpc('ta_feed_reports', { p_resolve: id }); await r.reload(); };
  return <Page title="Reported posts" back><State of={r} empty={r.data?.length === 0 && 'Nothing to review.'}>{r.data?.map((x) => <section key={x.post_id} className="card"><h2>{x.author_name}</h2><p>{x.body || 'Photo'}</p><p className="note">{x.reasons.join('; ')}</p><div className="buttons"><Do run={act(x.post_id, 'hide')}>Hide</Do><Do kind="btn danger" run={act(x.post_id, 'delete')}>Delete</Do><Do kind="btn quiet" run={act(x.post_id, null)}>Keep it</Do></div></section>)}</State></Page>;
}
