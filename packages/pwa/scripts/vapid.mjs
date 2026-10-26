// Generates a VAPID key pair. Public key goes to the apps (NEXT_PUBLIC_VAPID_PUBLIC_KEY / manage config.js) and to
// VAPID_PUBLIC_KEY; the private key is a server secret (VAPID_PRIVATE_KEY in Cloudflare Pages). Never commit either.
import { webcrypto as crypto } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
console.log(`VAPID_PUBLIC_KEY=${b64u(pub)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log('VAPID_SUBJECT=mailto:support@r4ckd.net');
