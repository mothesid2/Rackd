// Tiny static server for dist/ with the same SPA rule as public/_redirects (/board -> index.html). Test use only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.map': 'application/json' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  if (p === '' || p.endsWith('/') || p.endsWith('\\')) p = join(p, 'index.html');
  const tryRead = async (f) => readFile(join(root, f)).catch(() => null);
  let body = await tryRead(p);
  let type = types[extname(p)] ?? 'application/octet-stream';
  if (!body && /^board(\/|$)/.test(url.pathname.slice(1))) { body = await tryRead('index.html'); type = 'text/html'; }
  if (!body) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': p === 'sw.js' ? 'no-store' : 'no-cache' });
  res.end(body);
}).listen(3112, () => console.log('manage dist on :3112'));
