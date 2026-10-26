// One source image in, every icon out. Usage: node generate-icons.mjs --src logo.svg --out public/icons --bg "#101216"
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const one = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const src = resolve(one('--src'));
const out = resolve(one('--out'));
const bg = one('--bg', '#101216');
mkdirSync(out, { recursive: true });

// "any" icons: the mark centred on the background colour with ~14% breathing room.
async function plain(size, name, pad = 0.14) {
  const inner = Math.round(size * (1 - pad * 2));
  const mark = await sharp(src, { density: 384 }).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: bg } }).composite([{ input: mark, gravity: 'center' }]).png().toFile(join(out, name));
}
await plain(192, 'icon-192.png');
await plain(512, 'icon-512.png');
await plain(512, 'icon-maskable-512.png', 0.28);          // maskable safe zone is the inner 80% circle, so pad more
await plain(180, 'apple-touch-icon.png', 0.12);           // iOS applies its own rounding; must be opaque
console.log(`icons -> ${out}`);
