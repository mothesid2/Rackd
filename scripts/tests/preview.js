// Rackd POS Preview: own folder, sample shop, nothing leaves the computer.   npx electron scripts/tests/preview.js
process.env.RACKD_PREVIEW = '1';
const { app, session } = require('electron'), assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rackd-preview-')); app.setPath('appData', root);
const D = path.join(__dirname, '../../dist/main'), P = require(path.join(D, 'preview'));
let failed = 0, passed = 0; const check = async (name, fn) => { try { await fn(); passed++; console.log('  PASS  ' + name); } catch (e) { failed++; console.log('  FAIL  ' + name + '  ' + e.stack); } };
app.whenReady().then(async () => {
  const { getDb } = require(path.join(D, 'db/schema')), db = getDb(), { seedPreview } = require(path.join(D, 'previewData')), client = require(path.join(D, 'supabase/client'));
  await check('uses its own data folder', () => { assert.equal(app.getPath('userData'), path.join(root, 'Rackd POS Preview')); assert.ok(fs.existsSync(path.join(root, 'Rackd POS Preview', 'seivapes.db'))); });
  await check('has no cloud settings, even with keys in the environment', () => { process.env.SUPABASE_URL = 'https://example.test'; process.env.SUPABASE_ANON_KEY = 'k'; assert.equal(client.isSupabaseConfigured(), false); assert.equal(client.getSupabase(), null); });
  await check('cannot open a connection by fetch, socket or page', async () => {
    let reached = 0; const server = require('http').createServer((q, r) => { reached++; r.end('x'); }).on('connection', () => { reached++; }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port, net = require('net'), url = `http://127.0.0.1:${port}/`, failed = (e) => new Promise((r) => e.on('error', r).on('response', () => r(null)).on('connect', () => r(null)));
    await assert.rejects(fetch(url), /does not connect/); assert.ok(await failed(net.connect(port, '127.0.0.1'))); assert.ok(await failed(require('http').get(url))); assert.ok(await failed(require('https').get(url.replace('http', 'https'))));
    await assert.rejects(session.defaultSession.fetch(url), /ERR_BLOCKED_BY_CLIENT/); assert.equal(reached, 0); server.close();
  });
  await check('fills a sample shop once', () => {
    seedPreview(db); const n = (t) => db.prepare(`SELECT count(*) n FROM ${t}`).get().n; assert.deepEqual([n('users'), n('products'), n('transactions'), n('count_sessions')], [3, 14, 120, 3]);
    assert.ok(n('product_packs') >= 5); assert.deepEqual(db.prepare('SELECT status FROM count_sessions ORDER BY status').pluck().all(), ['completed', 'generated', 'review']); seedPreview(db); assert.equal(n('users'), 3);
    assert.equal(n('sync_queue'), 0);
  });
  await check('a real register is never seeded or changed', () => { delete process.env.RACKD_PREVIEW; const code = "const p=require(process.argv[1]);console.log(p.isPreview())"; const out = require('child_process').execFileSync(process.execPath, ['-e', code, path.join(D, 'preview.js')], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).toString().trim(); assert.equal(out, 'false'); });
  console.log(`\n${passed} passed, ${failed} failed`); app.exit(failed ? 1 : 0);
});
