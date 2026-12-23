// Signed unsubscribe tokens: HMAC-SHA256 over "tenant|email" so a link can't be forged for another address.
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlDecode(s: string): string {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

async function hmac(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg))));
}

export async function unsubLink(base: string, secret: string, tenant: string, email: string): Promise<string> {
  const e = b64url(enc.encode(email.toLowerCase()));
  const sig = await hmac(secret, `${tenant}|${email.toLowerCase()}`);
  return `${base}/functions/v1/email-unsubscribe?t=${tenant}&e=${e}&s=${sig}`;
}

export async function verifyUnsub(secret: string, tenant: string, email: string, sig: string): Promise<boolean> {
  const expected = await hmac(secret, `${tenant}|${email.toLowerCase()}`);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
