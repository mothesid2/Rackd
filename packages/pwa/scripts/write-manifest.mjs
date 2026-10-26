// Writes <out>/manifest.webmanifest from an app config JSON using the shared builder (src/manifest.ts).
// Usage: node write-manifest.mjs --config manage/pwa.config.json --out manage/dist
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const one = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const config = JSON.parse(readFileSync(resolve(one('--config')), 'utf8'));
const out = resolve(one('--out'));

const tmp = mkdtempSync(join(tmpdir(), 'rackd-manifest-'));
try {
  const file = join(tmp, 'manifest.mjs');
  await build({ entryPoints: [resolve(here, '../src/manifest.ts')], outfile: file, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' });
  const { buildManifest } = await import(pathToFileURL(file).href);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'manifest.webmanifest'), JSON.stringify(buildManifest(config), null, 2));
  console.log(`manifest -> ${join(out, 'manifest.webmanifest')}`);
} finally { rmSync(tmp, { recursive: true, force: true }); }
