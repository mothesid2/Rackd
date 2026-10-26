// Static build for manage.r4ckd.net: bundles the app (and the shared Storefront Manager module) into dist/, then
// adds the PWA pieces (manifest, icons, offline page, service worker with a Workbox precache manifest).
// Env (all optional at build time): SUPABASE_ANON_KEY lets the service worker tell public menu reads from user-token reads.
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, '../packages/storefront-admin');
const pwa = resolve(here, '../packages/pwa');
const { build } = createRequire(import.meta.url)(resolve(pkg, 'node_modules/esbuild'));
const dist = resolve(here, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// One copy of React for the whole bundle (the shared packages are symlinked and would otherwise bring their own).
const nm = (m) => resolve(pkg, 'node_modules', m);
await build({
  entryPoints: [resolve(here, 'src/main.tsx')],
  outfile: resolve(dist, 'app.js'),
  bundle: true, format: 'iife', platform: 'browser', target: ['chrome110', 'safari15'], minify: true, sourcemap: true, jsx: 'automatic',
  alias: { '@sfm': resolve(pkg, 'src'), react: nm('react'), 'react-dom': nm('react-dom'), '@supabase/supabase-js': nm('@supabase/supabase-js'), '@rackd/platform': resolve(here, '../packages/platform/src/index.ts'), '@rackd/pwa': resolve(pwa, 'src/index.tsx') },
  nodePaths: [resolve(pkg, 'node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
});
execSync(`npx tailwindcss -c tailwind.config.cjs -i src/styles.css -o "${resolve(dist, 'app.css')}" --minify`, { cwd: pkg, stdio: 'inherit' });

cpSync(resolve(here, 'index.html'), resolve(dist, 'index.html'));
cpSync(resolve(here, 'public'), dist, { recursive: true });           // _headers, _redirects, icons/, offline/
const cfg = existsSync(resolve(here, 'config.js')) ? 'config.js' : 'config.example.js';
writeFileSync(resolve(dist, 'config.js'), readFileSync(resolve(here, cfg)));

const node = process.execPath;
execFileSync(node, [resolve(pwa, 'scripts/write-manifest.mjs'), '--config', resolve(here, 'pwa.config.json'), '--out', dist], { stdio: 'inherit', cwd: pwa });
execFileSync(node, [resolve(pwa, 'scripts/build-sw.mjs'), '--dir', dist, '--app-name', 'Rackd Manage', '--offline', '/offline/index.html', '--board-url', '/board/', '--shell-url', '/index.html', '--shell-path', '/board',
  '--anon-key', process.env.SUPABASE_ANON_KEY ?? '', '--glob', '**/*.{html,js,css,png,webmanifest}'], { stdio: 'inherit', cwd: pwa });
