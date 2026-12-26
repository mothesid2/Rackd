// Local demo server: the built app, the real cloud functions on an in-memory Postgres (PGlite) and the real sign-in code.
// Nothing leaves this computer. Sign in as employee.demo@r4ckd.net, manager.demo@r4ckd.net or owner.demo@r4ckd.net with "demo password".
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handle, readJwt, Refused } from '../../supabase/functions/staff-app/core.ts';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '../..'), dist = join(here, '../dist'), port = Number(process.env.PORT ?? 3120), secret = 'local-demo';
const require = createRequire(join(root, 'package.json')), bcrypt = require('bcryptjs');
const lib = (m) => import(pathToFileURL(require.resolve(m)).href);
const { PGlite } = await lib('@electric-sql/pglite'), { pgcrypto } = await lib('@electric-sql/pglite/contrib/pgcrypto');
const db = new PGlite({ extensions: { pgcrypto } }), sql = (f) => readFileSync(join(root, 'supabase', f), 'utf8');
const runner = readFileSync(join(root, 'scripts/run-sql-tests.js'), 'utf8');
const migrations = [...new Set([...runner.slice(runner.indexOf('const order'), runner.indexOf('];')).matchAll(/'((?:tests|migrations)\/[^']+)'/g)].map((m) => m[1]))];
for (const f of migrations) await db.exec(sql(f));
await db.exec(sql('seed/staff_demo.sql').replace("'CHANGE-ME', false", "'demo password', false"));
export { db };

const files = new Map();
const one = async (q, p = []) => (await db.query(q, p)).rows[0] ?? null, sha = (s) => createHash('sha256').update(s).digest('hex');
async function asUser(jwt, fn, args) {
  const claims = await readJwt(jwt, secret, Date.now());
  if (!claims) throw new Refused('JWT expired', 401);
  if (!/^[a-z_]+$/.test(fn)) throw new Refused('unknown function', 404);
  const keys = Object.keys(args); if (keys.some((k) => !/^p_[a-z0-9_]+$/.test(k))) throw new Refused('bad argument', 400);
  const types = await one('select p.proretset as many, p.proargnames as names, (select array_agg(format_type(t, null) order by n) from unnest(p.proargtypes::oid[]) with ordinality x(t, n)) as types from pg_proc p where p.proname = $1', [fn]);
  if (!types || keys.some((k) => !types.names?.includes(k))) throw new Refused(`no function ${fn}(${keys})`, 404);
  const wrap = (k) => { const v = args[k], t = types.types[types.names.indexOf(k)]; return t === 'jsonb' && v !== null ? JSON.stringify(v) : v; };
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]); await tx.exec('set local role authenticated');
    try {
      const call = `public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}::${types.types[types.names.indexOf(k)]}`).join(', ')})`;
      const r = await tx.query(types.many ? `select * from ${call}` : `select ${call} as r`, keys.map(wrap)); return types.many ? r.rows : r.rows[0].r;
    } catch (e) { throw new Refused(e.message, e.code === '42501' ? 403 : 400); }
  });
}
const ACCOUNT = 'select a.* from staff_accounts a join employees_cloud e on e.tenant_id = a.tenant_id and e.uid = a.employee_uid and e.is_active where ';
const deps = {
  jwtSecret: secret, appUrl: `http://localhost:${port}`, now: Date.now, limited: () => false, log: (l) => console.log(l),
  accountByEmail: (e) => one(ACCOUNT + 'a.email = $1', [e]), accountOf: (t, e) => one(ACCOUNT + 'a.tenant_id = $1 and a.employee_uid = $2', [t, e]),
  setPassword: (a, h) => one('update staff_accounts set password_hash = $3, session_version = session_version + 1 where tenant_id = $1 and employee_uid = $2', [a.tenant_id, a.employee_uid, h]), touchLogin: async () => undefined,
  acceptInvite: async (c, m, h) => { try { return (await one('select staff_accept_invite($1, $2, $3) r', [c, m, h])).r; } catch (e) { throw new Refused(e.message); } },
  saveToken: (t) => one('insert into staff_tokens (token_hash, kind, tenant_id, employee_uid, device_id, expires_at) values ($1, $2, $3, $4, $5, $6)', [sha(t.token), t.kind, t.tenant_id, t.employee_uid, t.device_id, t.expires_at]),
  useToken: async (k, kind) => (await one('select staff_use_token($1, $2) r', [k, kind])).r, asUser,
  signedUrl: async (b, p, s) => { const id = crypto.randomUUID(); files.set(id, { ...files.get(`${b}/${p}`), until: Date.now() + s * 1000 }); return `http://localhost:${port}/files/${id}`; },
  upload: async (b, p, bytes, type) => { files.set(`${b}/${p}`, { bytes, type }); }, removeFiles: async (b, ps) => { ps.forEach((p) => files.delete(`${b}/${p}`)); },
  photosBy: async (t, e) => (await db.query('select photo_path from feed_posts where tenant_id = $1 and author_uid = $2 and photo_path is not null', [t, e])).rows.map((r) => r.photo_path),
  hash: (p) => bcrypt.hashSync(p, 4), compare: (p, h) => bcrypt.compareSync(p, h), email: async (to, s, b) => { console.log(`[email to ${to}] ${s}\n${b}`); return true; },
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(body ?? null) : body); };
  try {
    if (req.method === 'POST') {
      let raw = ''; for await (const c of req) raw += c;
      const body = raw ? JSON.parse(raw) : {}, bearer = (req.headers.authorization ?? '').replace('Bearer ', '');
      if (url.pathname === '/functions/v1/staff-app') return send(200, await handle(deps, body, bearer, 'local'));
      const fn = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1]; if (fn) return send(200, await asUser(bearer, fn, body));
      if (url.pathname === '/dev/sql') return send(200, (await db.query(body.q, body.p ?? [])).rows);          // for the browser tests
      if (url.pathname === '/dev/file') { files.set(body.path, { bytes: Buffer.from(body.data, 'base64'), type: body.type }); return send(200, {}); }
      return send(404, { error: 'not_found' });
    }
    if (url.pathname.startsWith('/files/')) { const f = files.get(url.pathname.slice(7)); return f?.bytes && f.until > Date.now() ? send(200, f.bytes, f.type) : send(403, { error: 'expired' }); }
    const p = normalize(join(dist, decodeURIComponent(url.pathname))), file = p.startsWith(dist) && extname(p) && existsSync(p) ? p : extname(url.pathname) && !url.pathname.startsWith('/inventory/') ? null : join(dist, 'index.html');
    return file ? send(200, readFileSync(file), TYPES[extname(file)] ?? 'application/octet-stream') : send(404, 'Not found', 'text/plain');
  } catch (e) { send(e instanceof Refused ? e.status : 500, { error: e.message }); if (!(e instanceof Refused)) console.error(e); }
}).listen(port, '127.0.0.1', () => console.log(`Rackd Staff demo on http://localhost:${port}`));
