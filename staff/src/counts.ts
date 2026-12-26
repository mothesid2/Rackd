import type { CountItem, CountResult, CountSession } from '../../src/shared/counts.ts';
import type { Store } from './native/types';
import { Offline, Refused } from './session.ts';

export type CountDetail = CountSession & { items: CountItem[]; left_out?: string[] };
export interface Results extends CountSession { not_counted: number; reasons: string[] | null; items: CountResult[] }
export interface Entry { uid: string; item: string; type: 'count' | 'recount'; units: number | null; at: string }
export interface Answer { uid: string; item: string; answer: 'yes' | 'no'; reason: string | null; note: string | null; at: string }
export type Change =
  | { fn: 'ct_entry'; args: { p_session: string; p_entries: Entry[]; p_device?: string } }
  | { fn: 'ct_add_item'; args: { p_session: string; p_item: string; p_barcode: string | null; p_name: string | null } }
  | { fn: 'ct_submit'; args: { p_session: string } }
  | { fn: 'ct_answer'; args: { p_session: string; p_answers: Answer[]; p_device?: string } };
const PREFIX = 'n:';
const waits = (e: unknown) => e instanceof Offline || (e instanceof Refused && (e.status === 401 || e.status >= 500));

/** Changes to counts. Each is written to the phone first, then sent in order. Every change carries its own ids, so sending one twice does nothing. */
export class Outbox {
  private sending: Promise<string[]> | null = null; private n = 0;
  private store: Store; private rpc: (fn: Change['fn'], args: object) => Promise<unknown>; private device: string;
  constructor(store: Store, rpc: (fn: Change['fn'], args: object) => Promise<unknown>, device: string) { this.store = store; this.rpc = rpc; this.device = device; }
  async queue(session?: string): Promise<Change[]> { return (await Promise.all((await this.store.keys(PREFIX)).map((k) => this.store.get<Change>(k)))).filter((c): c is Change => !!c && (!session || c.args.p_session === session)); }
  /** Keeps the change and tries to send everything that waits. False when it could not be sent yet. Throws when the server refused it. */
  async add(c: Change): Promise<boolean> {
    const key = `${PREFIX}${new Date().toISOString()}:${String(++this.n).padStart(6, '0')}`;
    await this.store.set(key, c.fn === 'ct_entry' || c.fn === 'ct_answer' ? { ...c, args: { ...c.args, p_device: this.device } } : c);
    try { let bad = await this.flush(); if (await this.store.get(key)) bad = [...bad, ...(await this.flush())]; if (bad.length) throw new Error(bad[0]); return true; }          // the second round is for a change added while the first was running
    catch (e) { if (waits(e)) return false; throw e; }
  }
  /** Returns what the server refused. Those changes are dropped, the rest stay until they are sent. */
  flush(): Promise<string[]> { return (this.sending ??= this.run().finally(() => { this.sending = null; })); }
  private async run(): Promise<string[]> {
    const bad: string[] = [];
    for (const key of await this.store.keys(PREFIX)) {
      const c = await this.store.get<Change>(key);
      if (c) try { await this.rpc(c.fn, c.args); await this.remember(c); } catch (e) { if (waits(e)) throw e; bad.push(e instanceof Error ? e.message : 'failed'); }
      await this.store.del(key);
    }
    return bad;
  }
  /** Keeps the phone's copy of the count in step with what was sent, so it is right when opened again without a connection. */
  private async remember(c: Change): Promise<void> {
    const key = countKey(c.args.p_session), had = await this.store.get<CountDetail>(key).catch(() => null);
    if (had?.items) await this.store.set(key, withChanges(had, [c])).catch(() => undefined);
  }
}
/** Where the last loaded copy of a count is kept on the phone. */
export const countKey = (uid: string) => `c:ct_session:${JSON.stringify({ p_session: uid })}`;
/** The count as this phone shows it: what the server last said plus changes that still wait. */
export function withChanges(c: CountDetail, queue: Change[]): CountDetail {
  const items = c.items.map((i) => ({ ...i })); let status = c.status;
  for (const q of queue) {
    if (q.fn === 'ct_entry') { for (const e of q.args.p_entries) { const i = items.find((x) => x.uid === e.item); if (i) i[e.type] = e.units; } if (status === 'generated') status = 'counting'; }
    if (q.fn === 'ct_add_item' && !items.some((i) => i.uid === q.args.p_item)) items.push({ uid: q.args.p_item, name: q.args.p_name ?? q.args.p_barcode ?? '', vendor: null, barcode: q.args.p_barcode, pack_name: null, pack_units: null, sort_index: 1 + Math.max(0, ...items.map((i) => i.sort_index)), write_in: true, placeholder: false, count: null, recount: null });
    if (q.fn === 'ct_submit') status = 'review';
  }
  return { ...c, status, items };
}
export function withAnswers(r: Results, queue: Change[]): Results {
  const given = new Map(queue.flatMap((q) => (q.fn === 'ct_answer' ? q.args.p_answers : [])).map((a) => [a.item, a]));
  return { ...r, items: r.items.map((i) => { const a = given.get(i.uid); return a && !i.answer ? { ...i, answer: a.answer, reason_code: a.reason, note: a.note } : i; }) };
}
