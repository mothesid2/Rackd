// Runs the real ipcMain handlers against a throwaway database. Requires electron (npm test).
const { app, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rackd-parts-'));
app.setPath('userData', dir);
const handlers = new Map();
ipcMain.handle = (name, fn) => { handlers.set(name, fn); };

const D = path.join(__dirname, '..', '..', 'dist');
const { getDb } = require(path.join(D, 'main/db/schema'));
const { setCurrentSession } = require(path.join(D, 'main/ipc/auth'));

const db = getDb();
const TENANT = '11111111-1111-1111-1111-111111111111', LOCATION = '22222222-2222-2222-2222-222222222222';
const setting = (k, v) => db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
setting('license_cache', JSON.stringify({ active: true, tier: 'pro', features: [], expires_at: null, tenant_id: TENANT, location_id: LOCATION, license_key: 'K' }));
setting('license_last_check', new Date().toISOString());

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  PASS  ' + name); } catch (e) { failed++; console.log('  FAIL  ' + name + '  — ' + (e.stack || e)); }
}
async function call(name, ...args) {
  const fn = handlers.get(name);
  if (!fn) throw new Error(`no handler ${name}`);
  return fn({}, ...args);
}
async function ok(name, ...args) {
  const r = await call(name, ...args);
  if (!r || !r.success) throw new Error(`${name}: ${r && r.error}`);
  return r;
}
function addUser(username, role, pin) {
  const bcrypt = require('bcryptjs');
  const uid = require('crypto').randomUUID();
  const id = Number(db.prepare('INSERT INTO users (uid, username, name, role, pin_hash, is_active, must_change_password, must_change_pin) VALUES (?,?,?,?,?,1,0,0)')
    .run(uid, username, username, role, bcrypt.hashSync(pin, 4)).lastInsertRowid);
  return { id, uid, username, role, pin };
}
const signIn = (u) => setCurrentSession(u ? { userId: u.id, username: u.username, name: u.username, role: u.role } : null);

function finish() {
  console.log(`\n${passed} passed, ${failed} failed`);
  db.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* electron may still hold a file */ }
  process.exit(failed ? 1 : 0);
}
const run = (main) => main().then(finish, (e) => { console.error(e); process.exit(1); });

module.exports = { db, check, call, ok, run, addUser, signIn, setting, handlers, D, TENANT, LOCATION };
