// Sign-in, files and account actions for the Rackd Staff app. Everything outside is passed in, so this runs in tests.
import { b64uToBytes, bytesToB64u } from '../_shared/webpush.ts';

export interface Account { tenant_id: string; employee_uid: string; email: string; password_hash: string | null; session_version: number; is_active: boolean }
export interface Deps {
  jwtSecret: string; appUrl: string;
  accountByEmail(email: string): Promise<Account | null>;
  accountOf(tenant: string, employee: string): Promise<Account | null>;      // null when the employee is switched off
  setPassword(a: Account, hash: string): Promise<void>;                      // also raises session_version
  touchLogin(a: Account): Promise<void>;
  acceptInvite(code: string, email: string, hash: string): Promise<{ tenant_id: string; employee_uid: string }>;
  saveToken(t: { token: string; kind: 'refresh' | 'magic'; tenant_id: string; employee_uid: string; device_id: string | null; expires_at: string }): Promise<void>;
  useToken(token: string, kind: 'refresh' | 'magic'): Promise<{ tenant_id: string; employee_uid: string; device_id: string | null } | null>;
  asUser<T>(jwt: string, fn: string, args: Record<string, unknown>): Promise<T>;
  signedUrl(bucket: string, path: string, seconds: number): Promise<string>;
  upload(bucket: string, path: string, bytes: Uint8Array, type: string): Promise<void>;
  removeFiles(bucket: string, paths: string[]): Promise<void>;
  photosBy(tenant: string, employee: string): Promise<string[]>;
  hash(password: string): string; compare(password: string, hash: string): boolean;
  email(to: string, subject: string, text: string): Promise<boolean>;
  limited(key: string, limit: number, windowMs: number): boolean;
  now(): number;
  log(line: string): void;
}
export class Refused extends Error { status: number; constructor(code: string, status = 400) { super(code); this.status = status; } }

export const ACCESS_SECONDS = 3600, REFRESH_DAYS = 60, CONFIRM_SECONDS = 600, DOC_URL_SECONDS = 60, PHOTO_URL_SECONDS = 600;
const MIN5 = 5 * 60_000;
const enc = new TextEncoder(), dec = new TextDecoder();
const hmac = (secret: string) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
export async function signJwt(claims: Record<string, unknown>, secret: string): Promise<string> {
  const input = `${bytesToB64u(enc.encode('{"alg":"HS256","typ":"JWT"}'))}.${bytesToB64u(enc.encode(JSON.stringify(claims)))}`;
  return `${input}.${bytesToB64u(new Uint8Array(await crypto.subtle.sign('HMAC', await hmac(secret), enc.encode(input))))}`;
}
export async function readJwt(token: string, secret: string, now: number): Promise<Record<string, unknown> | null> {
  try {
    const [h, p, s] = token.split('.');
    if (JSON.parse(dec.decode(b64uToBytes(h))).alg !== 'HS256') return null;
    if (!(await crypto.subtle.verify('HMAC', await hmac(secret), b64uToBytes(s) as BufferSource, enc.encode(`${h}.${p}`)))) return null;
    const c = JSON.parse(dec.decode(b64uToBytes(p)));
    return typeof c.exp === 'number' && c.exp > now / 1000 ? c : null;
  } catch { return null; }
}
const newToken = () => bytesToB64u(crypto.getRandomValues(new Uint8Array(32)));
const text = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const uuid = (v: unknown) => { const s = text(v, 36); if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)) throw new Refused('id_invalid'); return s.toLowerCase(); };
function bytesOf(v: unknown, max: number): Uint8Array {
  if (typeof v !== 'string' || v.length > max * 1.4) throw new Refused('file_too_large', 413);
  let b: Uint8Array;
  try { b = b64uToBytes(v.replace(/=+$/, '')); } catch { throw new Refused('file_invalid'); }
  if (b.length > max) throw new Refused('file_too_large', 413);
  return b;
}
export function imageType(b: Uint8Array): 'jpg' | 'png' | 'webp' | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (dec.decode(b.slice(0, 4)) === 'RIFF' && dec.decode(b.slice(8, 12)) === 'WEBP') return 'webp';
  return null;
}

export async function handle(d: Deps, body: Record<string, unknown>, bearer: string, ip: string): Promise<unknown> {
  const device = text(body.device_id, 100) || null;
  const session = async (tenant: string, employee: string, confirmed: boolean, dev: string | null) => {
    const a = await d.accountOf(tenant, employee);
    if (!a || !a.is_active) throw new Refused('account_off', 401);
    const iat = Math.floor(d.now() / 1000), refresh = newToken();
    const access = await signJwt({ role: 'authenticated', aud: 'authenticated', kind: 'staff', staff_tenant_id: tenant, employee_uid: employee, sv: a.session_version, iat, exp: iat + ACCESS_SECONDS, ...(confirmed ? { confirmed_at: iat } : {}) }, d.jwtSecret);
    await d.saveToken({ token: refresh, kind: 'refresh', tenant_id: tenant, employee_uid: employee, device_id: dev, expires_at: new Date(d.now() + REFRESH_DAYS * 86_400_000).toISOString() });
    return { access_token: access, refresh_token: refresh, expires_at: (iat + ACCESS_SECONDS) * 1000 };
  };
  const me = async () => {
    const c = await readJwt(bearer, d.jwtSecret, d.now());
    if (!c) throw new Refused('sign_in_again', 401);
    return c;
  };
  const staff = async () => {
    const c = await me();
    if (c.kind !== 'staff') throw new Refused('forbidden', 403);
    const a = await d.accountOf(String(c.staff_tenant_id), String(c.employee_uid));
    if (!a || !a.is_active || a.session_version !== c.sv) throw new Refused('sign_in_again', 401);
    return a;
  };
  const checkPassword = (a: Account | null, password: unknown) => {
    // the same work for an unknown address, so timing does not say whether an account exists
    const good = d.compare(typeof password === 'string' ? password : '', a?.password_hash || '$2a$10$7EqJtq98hPqEX7fNZaFWoOhi5BWX4Z3B4Yl6xQp1Zr0x8n0q1Q6lW');
    return !!a?.password_hash && good;
  };
  const strong = (p: unknown) => { if (typeof p !== 'string' || p.length < 10 || p.length > 72) throw new Refused('password_too_short'); return p; };

  switch (body.action) {
    case 'sign_in': {
      const email = text(body.email).toLowerCase();
      if (d.limited(`ip:${ip}`, 30, MIN5) || d.limited(`in:${email}`, 8, MIN5)) throw new Refused('too_many_attempts', 429);
      const a = await d.accountByEmail(email);
      if (!checkPassword(a, body.password) || !a!.is_active) throw new Refused('wrong_sign_in', 401);
      const s = await session(a!.tenant_id, a!.employee_uid, true, device);
      await d.touchLogin(a!);
      return s;
    }
    case 'accept_invite': {
      if (d.limited(`ip:${ip}`, 30, MIN5) || d.limited(`inv:${ip}`, 10, MIN5)) throw new Refused('too_many_attempts', 429);
      const r = await d.acceptInvite(text(body.code, 40), text(body.email).toLowerCase(), d.hash(strong(body.password)));
      return session(r.tenant_id, r.employee_uid, true, device);
    }
    case 'request_link': {
      const email = text(body.email).toLowerCase();
      if (d.limited(`ip:${ip}`, 30, MIN5) || d.limited(`ln:${email}`, 3, 15 * 60_000)) throw new Refused('too_many_attempts', 429);
      const a = await d.accountByEmail(email);
      if (a?.is_active) {
        const token = newToken();
        await d.saveToken({ token, kind: 'magic', tenant_id: a.tenant_id, employee_uid: a.employee_uid, device_id: null, expires_at: new Date(d.now() + 15 * 60_000).toISOString() });
        await d.email(a.email, 'Your Rackd Staff sign-in link', `Open this link on your phone to sign in. It works once, for 15 minutes.\n\n${d.appUrl}/link/${token}\n\nIf you did not ask for it, you can ignore this email.`);
      }
      return { ok: true };          // same answer either way
    }
    case 'use_link': {
      if (d.limited(`ip:${ip}`, 30, MIN5)) throw new Refused('too_many_attempts', 429);
      const t = await d.useToken(text(body.token), 'magic');
      if (!t) throw new Refused('link_invalid', 401);
      return session(t.tenant_id, t.employee_uid, true, device);
    }
    case 'refresh': case 'confirm_device': {
      if (d.limited(`rf:${ip}`, 300, MIN5)) throw new Refused('too_many_attempts', 429);
      const t = await d.useToken(text(body.refresh_token), 'refresh');
      if (!t) throw new Refused('sign_in_again', 401);
      // confirm_device follows Face ID, a fingerprint or the phone's passcode; the app keeps the refresh token behind it
      return session(t.tenant_id, t.employee_uid, body.action === 'confirm_device', t.device_id);
    }
    case 'confirm': {
      const a = await staff();
      if (d.limited(`cf:${a.employee_uid}`, 8, MIN5)) throw new Refused('too_many_attempts', 429);
      if (!checkPassword(a, body.password)) throw new Refused('wrong_password', 403);
      return session(a.tenant_id, a.employee_uid, true, device);
    }
    case 'change_password': {
      const a = await staff();
      if (d.limited(`cf:${a.employee_uid}`, 8, MIN5)) throw new Refused('too_many_attempts', 429);
      if (!checkPassword(a, body.password)) throw new Refused('wrong_password', 403);
      await d.setPassword(a, d.hash(strong(body.new_password)));
      return session(a.tenant_id, a.employee_uid, true, device);
    }
    case 'sign_out': {
      if (body.refresh_token) await d.useToken(text(body.refresh_token), 'refresh');
      return { ok: true };
    }
    case 'open_doc': {
      await staff();
      const path = await d.asUser<string>(bearer, 'ta_doc_open', { p_id: uuid(body.id) });
      return { url: await d.signedUrl('tax-documents', path, DOC_URL_SECONDS), seconds: DOC_URL_SECONDS };
    }
    case 'upload_doc': {
      const c = await me();
      await d.asUser(bearer, 'ta_doc_log', {});                 // owners only; throws for everyone else before anything is stored
      const tenant = String(c.staff_tenant_id ?? c.tenant_id), employee = uuid(body.employee_uid), bytes = bytesOf(body.file, 10 * 1024 * 1024);
      if (dec.decode(bytes.slice(0, 5)) !== '%PDF-') throw new Refused('pdf_only');
      const path = `${tenant}/${employee}/${crypto.randomUUID()}.pdf`;
      await d.upload('tax-documents', path, bytes, 'application/pdf');
      try { return { id: await d.asUser(bearer, 'ta_doc_add', { p_employee: employee, p_year: Number(body.year), p_type: text(body.type, 10), p_path: path }) }; }
      catch (e) { await d.removeFiles('tax-documents', [path]); throw e; }
    }
    case 'upload_photo': {
      const a = await staff();
      if (d.limited(`ph:${a.employee_uid}`, 20, MIN5)) throw new Refused('too_many_attempts', 429);
      const bytes = bytesOf(body.file, 8 * 1024 * 1024), ext = imageType(bytes);
      if (!ext) throw new Refused('image_only');
      const path = `${a.tenant_id}/${crypto.randomUUID()}.${ext}`;
      await d.upload('team-photos', path, bytes, ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
      return { path };
    }
    case 'photos': {
      await staff();
      const posts = (Array.isArray(body.posts) ? body.posts : []).slice(0, 50).map(uuid);
      const rows = await d.asUser<{ id: string; path: string }[]>(bearer, 'ta_photo_paths', { p_posts: posts });
      return Object.fromEntries(await Promise.all(rows.map(async (r) => [r.id, await d.signedUrl('team-photos', r.path, PHOTO_URL_SECONDS)])));
    }
    case 'delete_account': {
      const a = await staff();
      if (d.limited(`cf:${a.employee_uid}`, 8, MIN5)) throw new Refused('too_many_attempts', 429);
      if (!checkPassword(a, body.password)) throw new Refused('wrong_password', 403);
      const photos = await d.photosBy(a.tenant_id, a.employee_uid);
      await d.asUser(bearer, 'ta_account_delete', {});
      if (photos.length) await d.removeFiles('team-photos', photos);
      return { ok: true };
    }
    case 'crash': {                  // the app already removed anything personal; keep it to one short line anyway
      if (!d.limited(`cr:${ip}`, 5, MIN5)) d.log(`app crash ${text(body.at, 200)} ${text(body.s, 200)}`.replace(/[^\x20-\x7e]/g, ' ').replace(/\S+@\S+/g, '(email)'));
      return { ok: true };
    }
    default: throw new Refused('unknown_action');
  }
}
