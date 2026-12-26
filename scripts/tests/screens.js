// Opens real register screens against a throwaway database and saves pictures of them, for looking at by hand.
//   npx electron scripts/tests/screens.js <output folder> [page ...]
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [out, ...only] = process.argv.slice(2);
if (!out) { console.error('output folder required'); process.exit(1); }
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rackd-screens-')));
const D = path.join(__dirname, '..', '..', 'dist');

// page path, name, script to run before the picture
const PAGES = [
  ['merchandise/inventory.html', 'inventory', ''],
  ['merchandise/inventory.html', 'packs-editor', "openPacks(products.find(p => p.barcode === 'DEMO-CIG-1').id)"],
  ['merchandise/inventory.html', 'adjust', "[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Adjust').click()"],
  ['merchandise/receive-invoice.html', 'receive', "[...document.querySelectorAll('button')].find(b => /New Invoice/.test(b.textContent)).click()"],
  ['merchandise/reorder.html', 'reorder', ''],
  ['merchandise/pack-reports.html', 'pack-reports', ''],
  ['merchandise/index.html', 'merchandise', ''],
  ['merchandise/categories.html', 'categories', "selectCategory(categories.find(c => c.name === 'Snacks').id)"],
  ['merchandise/categories.html', 'categories-print', "void printSheet(categories.find(c => c.name === 'Snacks').id)"],
  ['merchandise/counts.html', 'counts', ''],
  ['merchandise/counts.html', 'counts-entry', "[...document.querySelectorAll('tr')].find(r => /Printed/.test(r.textContent)).querySelector('[data-c]').click()"],
  ['merchandise/counts.html', 'counts-results', "[...document.querySelectorAll('tr')].find(r => /Needs answers/.test(r.textContent)).querySelector('[data-c]').click()"],
  ['merchandise/counts.html', 'shrink', "document.querySelector('[data-v=shrink]').click()"],
  ['timeclock/index.html', 'timeclock', "(document.getElementById('who').value = '00000000-0000-4000-8000-000000000002', loadHours())"],
  ['timeclock/index.html', 'timeclock-edit', "(async () => { document.getElementById('who').value = '00000000-0000-4000-8000-000000000002'; await loadHours(); openEdit(0); })()"],
  ['login/index.html', 'login', ''],
  ['login/index.html', 'login-clock', "(async () => { setClockMode(true); await new Promise(r => setTimeout(r, 300)); selectPinUser(2, 'Sam Lee'); await openClock(2, '1234', 'in'); })()"],
  ['pos/index.html', 'pos', "(async () => { const a = await api.getProductByBarcode('DEMO-CIG-1-CT'); addToCart(a.product); const b = await api.getProductByBarcode('DEMO-LIQ-1'); addToCart(b.product); renderCart(); })()"],
];
module.exports = { PAGES };

app.whenReady().then(async () => {
  const { getDb } = require(path.join(D, 'main/db/schema'));
  const db = getDb();
  const auth = require(path.join(D, 'main/ipc/auth'));
  for (const f of fs.readdirSync(path.join(D, 'main/ipc'))) {
    if (!f.endsWith('.js')) continue;
    const m = require(path.join(D, 'main/ipc', f));
    for (const k of Object.keys(m)) if (/^register\w*Handlers$/.test(k)) { try { m[k](() => null); } catch (e) { console.log(k, String(e)); } }
  }
  ipcMain.handle('customerDisplay:update', () => ({ success: true }));
  ipcMain.handle('diagnostics:reportError', (_e, x) => { console.log('  reported by page:', JSON.stringify(x).slice(0, 300)); return { success: true }; });
  const put = (k, v) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, v);
  put('license_cache', JSON.stringify({ active: true, tier: 'pro', features: [], expires_at: null, tenant_id: '11111111-1111-1111-1111-111111111111', location_id: '22222222-2222-2222-2222-222222222222', license_key: 'K' }));
  put('license_last_check', new Date().toISOString());
  const id = Number(db.prepare("INSERT INTO users (uid, username, name, role, pin_hash, is_active) VALUES ('00000000-0000-4000-8000-000000000001','pat','Pat Doe','manager','x',1)").run().lastInsertRowid);
  auth.setCurrentSession({ userId: id, username: 'pat', name: 'Pat Doe', role: 'manager' });
  db.prepare("INSERT INTO users (uid, username, name, role, pin_hash, is_active) VALUES ('00000000-0000-4000-8000-000000000002','sam','Sam Lee','cashier',?,1)").run(require('bcryptjs').hashSync('1234', 4));
  for (const [h, len, back] of [[9, 8, 0], [33, 7, 1], [57, 6.5, 2]]) {
    const a = Date.now() - h * 3600000 - 20 * 3600000, id2 = `t${back}`;
    db.prepare("INSERT INTO time_clock (uid, employee_uid, employee_name, clock_in, clock_out, source, edited_at) VALUES (?, '00000000-0000-4000-8000-000000000002', 'Sam Lee', ?, ?, 'pos', ?)").run(id2, new Date(a).toISOString(), new Date(a + len * 3600000).toISOString(), back === 1 ? new Date().toISOString() : null);
    db.prepare('INSERT INTO time_breaks (uid, entry_uid, start_at, end_at) VALUES (?, ?, ?, ?)').run('b' + id2, id2, new Date(a + 3 * 3600000).toISOString(), new Date(a + 3.5 * 3600000).toISOString());
  }
  require('../seed-packs-demo').seed(db);
  if (fs.existsSync(path.join(__dirname, '..', 'seed-counts-demo.js'))) require('../seed-counts-demo').seed(db);
  fs.mkdirSync(out, { recursive: true });
  const win = new BrowserWindow({ width: 1366, height: 850, show: false, webPreferences: { preload: path.join(D, 'main/preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, offscreen: true } });
  win.webContents.on('console-message', (e, level, message) => { const m = e.message ?? message, l = e.level ?? level; if (l === 'error' || l === 3) console.log('  page error:', m); });
  for (const [page, name, script] of PAGES) {
    if (only.length && !only.includes(name)) continue;
    await win.loadFile(path.join(__dirname, '../../src/renderer', page));
    await new Promise((r) => setTimeout(r, 900));
    if (script) await win.webContents.executeJavaScript(`Promise.resolve(${script}).then(() => document.querySelectorAll('.modal-overlay[style*=flex]').length)`).then((n) => console.log('  dialogs open:', n)).catch((e) => console.log('  script error', name, String(e)));
    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(path.join(out, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    console.log('saved', name);
  }
  app.exit(0);
});
