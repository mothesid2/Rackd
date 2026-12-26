// Builds the staff app into dist/ (used as it is by the website and by the iPhone and Android projects).
//   node build.mjs          uses config.js, or config.example.js when there is none
//   node build.mjs --dev    points at the local demo server (dev/server.mjs)
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), dist = join(here, 'dist'), dev = process.argv.includes('--dev');
process.chdir(here);
rmSync(dist, { recursive: true, force: true }); mkdirSync(dist, { recursive: true });
const common = { bundle: true, platform: 'browser', target: ['chrome110', 'safari16'], minify: !dev, define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"' }, logLevel: 'warning', metafile: true };
const app = await build({ ...common, entryPoints: { app: 'src/main.tsx' }, outdir: dist, format: 'esm', splitting: true, chunkNames: 'js/[name]-[hash]', jsx: 'automatic' });
const worker = await build({ ...common, entryPoints: { 'pdf.worker': 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs' }, outdir: dist, format: 'esm' });
await build({ ...common, entryPoints: ['src/styles.css'], outfile: join(dist, 'app.css') });

// The staff app must not contain any customer ordering code: only its own source, src/shared and its packages may be in it.
const foreign = [...Object.keys(app.metafile.inputs), ...Object.keys(worker.metafile.inputs)].filter((f) => !/^(src\/|node_modules\/|\.\.\/src\/shared\/|<define:)/.test(f));
if (foreign.length) { console.error('These files do not belong in the staff app:\n' + foreign.join('\n')); process.exit(1); }

const cfg = dev ? "window.RACKD_STAFF = { url: location.origin, anonKey: 'local', supportEmail: 'support@r4ckd.net', privacyUrl: '/privacy.html', termsUrl: '/terms.html' };\n" : readFileSync(existsSync('config.js') ? 'config.js' : 'config.example.js', 'utf8');
writeFileSync(join(dist, 'config.js'), cfg);
const api = /url: '(https:\/\/[^']+)'/.exec(cfg)?.[1] ?? '';
const csp = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${api}; connect-src 'self' blob: ${api}; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'`;
writeFileSync(join(dist, 'index.html'), readFileSync('index.html', 'utf8').replace('__CSP__', csp));
cpSync('public', dist, { recursive: true });
// Links from messages open the app: both stores check these files on the website. Filled in once the store accounts exist.
if (process.env.APPLE_TEAM_ID || process.env.ANDROID_CERT_SHA256) {
  mkdirSync(join(dist, '.well-known'), { recursive: true });
  if (process.env.APPLE_TEAM_ID) writeFileSync(join(dist, '.well-known/apple-app-site-association'), JSON.stringify({ applinks: { details: [{ appIDs: [`${process.env.APPLE_TEAM_ID}.net.r4ckd.staff`], components: [{ '/': '/*.html', exclude: true }, { '/': '/*' }] }] } }));
  if (process.env.ANDROID_CERT_SHA256) writeFileSync(join(dist, '.well-known/assetlinks.json'), JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: 'net.r4ckd.staff', sha256_cert_fingerprints: process.env.ANDROID_CERT_SHA256.split(',') } }]));
}
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(d, f.name)) : [join(d, f.name)]));
const list = files(dist).map((f) => '/' + relative(dist, f).replace(/\\/g, '/')).filter((f) => !/^\/(_|privacy|terms|delete-account|support|\.well-known|sw\.js)/.test(f)).sort();
const version = createHash('sha256').update(list.map((f) => f + readFileSync(join(dist, f)).toString('base64')).join()).digest('hex').slice(0, 12);
writeFileSync(join(dist, 'sw.js'), readFileSync('src/sw.js', 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(list)));
console.log(`staff app -> ${resolve(dist)} (${list.length} files${dev ? ', local demo' : ''})`);
