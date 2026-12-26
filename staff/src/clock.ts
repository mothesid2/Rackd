import type { Store } from './native/types';
import { Offline, Refused } from './session.ts';

export type Action = 'in' | 'out' | 'break_start' | 'break_end';
export interface OpenEntry { uid: string; clock_in: string; location_id: string; break_start: string | null }
export interface Punch { event: string; action: Action; at: string; location: string | null; note: string | null; distance: number | null }
export interface PunchResult { ok: boolean; error?: string; flags?: string[]; queued?: boolean }
type Rpc = (name: 'ta_clock', args: Record<string, unknown>) => Promise<PunchResult>;
const PREFIX = 'q:';

/** Clock state = what the server last said plus punches still waiting on this phone. No timers run in the background. */
export function withQueue(open: OpenEntry | null, queue: Punch[]): OpenEntry | null {
  let o = open ? { ...open } : null;
  for (const p of queue) {
    if (p.action === 'in') o ??= { uid: p.event, clock_in: p.at, location_id: p.location ?? '', break_start: null };
    else if (p.action === 'out') o = null;
    else if (o) o.break_start = p.action === 'break_start' ? o.break_start ?? p.at : null;
  }
  return o;
}
/** Punches go straight to the server; without a connection they wait here and are sent in order, each exactly once (the event id). */
export class Clock {
  private sending: Promise<PunchResult[]> | null = null;
  private store: Store; private rpc: Rpc; private device: string; private now: () => number;
  constructor(store: Store, rpc: Rpc, device: string, now: () => number = Date.now) { this.store = store; this.rpc = rpc; this.device = device; this.now = now; }
  async queue(): Promise<Punch[]> { return (await Promise.all((await this.store.keys(PREFIX)).map((k) => this.store.get<Punch>(k)))).filter((p): p is Punch => !!p); }
  private send(p: Punch, waited: boolean): Promise<PunchResult> {
    return this.rpc('ta_clock', { p_event: p.event, p_action: p.action, p_device: this.device, p_location: p.location, p_note: p.note, p_distance_m: p.distance, ...(waited ? { p_at: p.at, p_device_now: new Date(this.now()).toISOString() } : {}) });
  }
  async punch(action: Action, extra: { location?: string | null; note?: string | null; distance?: number | null } = {}): Promise<PunchResult> {
    const p: Punch = { event: crypto.randomUUID(), action, at: new Date(this.now()).toISOString(), location: extra.location ?? null, note: extra.note ?? null, distance: extra.distance ?? null };
    const key = `${PREFIX}${p.at}:${p.event}`;
    await this.store.set(key, p);                                    // on disk first: closing the app now does not lose it
    if ((await this.queue()).length > 1) { void this.flush().catch(() => undefined); return { ok: true, queued: true }; }          // earlier ones go first
    try { const r = await this.send(p, false); await this.store.del(key); return r; }
    catch (e) { if (e instanceof Offline || (e instanceof Refused && e.status === 401)) return { ok: true, queued: true }; await this.store.del(key); throw e; }
  }
  /** Sends what waits. Returns the answers that need the person's attention. */
  flush(): Promise<PunchResult[]> { return (this.sending ??= this.run().finally(() => { this.sending = null; })); }
  private async run(): Promise<PunchResult[]> {
    const bad: PunchResult[] = [];
    for (const key of await this.store.keys(PREFIX)) {
      const p = await this.store.get<Punch>(key);
      if (!p) continue;
      try { const r = await this.send(p, true); if (!r.ok || r.flags?.includes('clock_skew')) bad.push(r); }
      catch (e) { if (e instanceof Refused && e.status !== 401 && e.status < 500) bad.push({ ok: false, error: e.message }); else throw e; }        // keep it and try again later
      await this.store.del(key);
    }
    return bad;
  }
}
/** Metres between two points. */
export function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(x)));
}
