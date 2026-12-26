import type { SecureStore, Store } from './native/types';

export interface Config { url: string; anonKey: string; vapidPublicKey?: string; supportEmail: string; privacyUrl: string; termsUrl: string }
export class Offline extends Error { constructor() { super('offline'); } }
export class Refused extends Error { status: number; constructor(code: string, status: number) { super(code); this.status = status; } }
interface Tokens { access_token: string; refresh_token: string; expires_at: number }
const REFRESH = 'refresh', CONFIRM_MS = 9 * 60_000;                    // the server allows 10 minutes

/** Signed-in state. The access token lives in memory only; the refresh token in the phone's secure storage. */
export class Session {
  private access = ''; private expires = 0; private confirmedAt = 0; private refreshing: Promise<void> | null = null;
  onSignedOut: () => void = () => undefined;
  private c: Config; private secure: SecureStore; private store: Store; private http: typeof fetch; private now: () => number;
  constructor(c: Config, secure: SecureStore, store: Store, http: typeof fetch = (...a) => fetch(...a), now: () => number = Date.now) { this.c = c; this.secure = secure; this.store = store; this.http = http; this.now = now; }

  async restore(): Promise<boolean> { return !!(await this.secure.get(REFRESH)); }
  async deviceId(): Promise<string> {
    let id = await this.store.get<string>('device');
    if (!id) { id = crypto.randomUUID(); await this.store.set('device', id); }
    return id;
  }
  private async post(path: string, body: unknown, bearer: string): Promise<unknown> {
    let res: Response;
    try { res = await this.http(this.c.url + path, { method: 'POST', headers: { 'content-type': 'application/json', apikey: this.c.anonKey, authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) }); }
    catch { throw new Offline(); }
    if (res.status >= 502 && res.status <= 504) throw new Offline();
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { if (res.ok) throw new Offline(); }          // a sign-in page of a public Wi-Fi network answers like this
    if (!res.ok) { const e = data as { error?: string; message?: string } | null; throw new Refused(e?.error ?? e?.message ?? 'server_error', res.status); }
    return data;
  }
  private async keep(t: Tokens, confirmed: boolean): Promise<void> {
    await this.secure.set(REFRESH, t.refresh_token);
    this.access = t.access_token; this.expires = t.expires_at; if (confirmed) this.confirmedAt = this.now();
  }
  private fn(action: string, body: object, bearer = this.c.anonKey) { return this.post('/functions/v1/staff-app', { action, ...body }, bearer); }
  async signIn(action: 'sign_in' | 'accept_invite' | 'use_link', body: object): Promise<void> { await this.keep(await this.fn(action, { ...body, device_id: await this.deviceId() }) as Tokens, true); }
  async reportCrash(c: object): Promise<void> { await this.fn('crash', c); }
  async requestLink(email: string): Promise<void> { await this.fn('request_link', { email }); }

  private async renew(action: 'refresh' | 'confirm_device'): Promise<void> {
    const old = await this.secure.get(REFRESH);
    if (!old) throw new Refused('sign_in_again', 401);
    try { await this.keep(await this.fn(action, { refresh_token: old }) as Tokens, action === 'confirm_device'); }
    catch (e) { if (e instanceof Refused && e.status === 401) await this.end(); throw e; }
  }
  private async token(): Promise<string> {
    if (this.now() > this.expires - 60_000) await (this.refreshing ??= this.renew('refresh').finally(() => { this.refreshing = null; }));
    return this.access;
  }
  private async authed<T>(send: (bearer: string) => Promise<unknown>): Promise<T> {
    try { return await send(await this.token()) as T; }
    catch (e) {
      if (!(e instanceof Refused) || (e.status !== 401 && e.message !== 'sign_in_again')) throw e;
      if (!(await this.restore())) throw e;                          // already signed out: keep the reason
      this.expires = 0;                                              // an expired token or a phone clock that is off: one fresh try
      return await send(await this.token()) as T;
    }
  }
  rpc<T>(name: string, args: object): Promise<T> { return this.authed((b) => this.post(`/rest/v1/rpc/${name}`, args, b)); }
  call<T>(action: string, body: object = {}): Promise<T> { return this.authed((b) => this.fn(action, body, b)); }

  get confirmed(): boolean { return this.now() - this.confirmedAt < CONFIRM_MS; }
  async confirmPassword(password: string): Promise<void> { await this.keep(await this.call<Tokens>('confirm', { password }), true); }
  /** After the phone confirmed the person. */
  async confirmDevice(): Promise<void> { if (this.refreshing) await this.refreshing; await (this.refreshing = this.renew('confirm_device').finally(() => { this.refreshing = null; })); }
  async changePassword(password: string, new_password: string): Promise<void> { await this.keep(await this.call<Tokens>('change_password', { password, new_password }), true); }
  async signOut(): Promise<void> {
    const t = await this.secure.get(REFRESH);
    if (t) await this.fn('sign_out', { refresh_token: t }).catch(() => undefined);
    await this.end();
  }
  /** Forgets the person on this device. */
  async end(): Promise<void> { this.access = ''; this.expires = 0; this.confirmedAt = 0; await this.secure.del(REFRESH); this.onSignedOut(); }
}
