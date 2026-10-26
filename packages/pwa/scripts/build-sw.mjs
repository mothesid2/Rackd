// Builds <dir>/sw.js: bundles src/sw.ts with esbuild, then injects the Workbox precache manifest for the files in <dir>.
// Usage: node build-sw.mjs --dir out --app-name "Rackd" --offline /offline/ --board-url /orders/ [--anon-key KEY] [--glob "**/*.html"]...
// (This is `injectManifest`, the same mechanism vite-plugin-pwa uses, run after the app's own build.)
import { build } from 'esbuild';
import { injectManifest } from 'workbox-build';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const one = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const many = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : []));

const dir = resolve(one('--dir'));
const config = {
  offlineUrl: one('--offline', '/offline/'),
  anonKey: one('--anon-key', process.env.SUPABASE_ANON_KEY ?? ''),
  appName: one('--app-name', 'Rackd'),
  boardUrl: one('--board-url', '/'),
  shellUrl: one('--shell-url', ''),                 // SPA shell served for the app's own routes when offline
  shellPaths: args.flatMap((a, i) => (a === '--shell-path' ? [args[i + 1]] : [])),
};
const globs = many('--glob');
const ignores = many('--ignore');

const tmp = mkdtempSync(join(tmpdir(), 'rackd-sw-'));
try {
  const bundled = join(tmp, 'sw.js');
  await build({
    entryPoints: [resolve(here, '../src/sw.ts')], outfile: bundled, bundle: true, format: 'iife', platform: 'browser',
    target: ['chrome100', 'safari15'], minify: false, define: { __RACKD_SW_CONFIG__: JSON.stringify(config), 'process.env.NODE_ENV': '"production"' },
    logLevel: 'warning',
  });
  const res = await injectManifest({
    swSrc: bundled, swDest: join(dir, 'sw.js'), globDirectory: dir,
    globPatterns: globs.length ? globs : ['**/*.{html,js,css,svg,png,webmanifest,woff2}'],
    globIgnores: ['sw.js', '**/*.map', '_headers', '_redirects', ...ignores],
    maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
  });
  console.log(`sw.js: precaching ${res.count} files (${(res.size / 1024).toFixed(0)} KiB)`);
  if (res.warnings.length) console.warn(res.warnings.join('\n'));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
