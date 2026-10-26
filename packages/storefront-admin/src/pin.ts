// Device-local PIN for /board. This is a convenience lock for a shared iPad (so a passer-by cannot tap through orders),
// layered over the normal sign-in. It does not replace authentication: the session token is unchanged.
import { platform } from '@rackd/platform';

const KEY = 'rackd.board.pin';
const ITER = 120_000;
const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer, iterations: ITER }, k, 256));
}

export const validPin = (pin: string) => /^\d{4,8}$/.test(pin);
export const hasPin = () => platform().storage.get(KEY) !== null;
export const clearPin = () => platform().storage.remove(KEY);

export async function setPin(pin: string): Promise<void> {
  if (!validPin(pin)) throw new Error('pin_invalid');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  platform().storage.set(KEY, `${b64(salt)}.${b64(await derive(pin, salt))}`);
}

export async function checkPin(pin: string): Promise<boolean> {
  const raw = platform().storage.get(KEY);
  if (!raw || !validPin(pin)) return false;
  const [s, h] = raw.split('.');
  const got = await derive(pin, unb64(s));
  const want = unb64(h);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ (want[i] ?? 0);        // constant-time compare
  return diff === 0;
}
