// The same expectations run against the iPhone and the Android build of the phone layer, with stand-in plugins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { device, ANDROID_CHANNELS } from '../src/native/device.ts';
import { web } from '../src/native/web.ts';
import { CHANNELS } from '../../supabase/functions/staff-app/push.ts';

globalThis.addEventListener ??= () => {};
const tick = () => new Promise((r) => setTimeout(r));
function phone(platform, over = {}) {
  const on = {}, log = [], keychain = new Map(), rows = new Map(); let pending = [];
  const listen = (n) => ({ addListener: async (e, f) => { on[`${n}.${e}`] = f; } });
  const p = {
    App: { ...listen('App'), exitApp: async () => log.push('exit') },
    Push: { ...listen('Push'), checkPermissions: async () => ({ receive: 'prompt' }), requestPermissions: async () => ({ receive: 'granted' }), createChannel: async (c) => log.push(`channel ${c.id}`), register: async () => on['Push.registration']({ value: 'token-1' }), unregister: async () => log.push('unregister') },
    Local: { ...listen('Local'), requestPermissions: async () => ({ display: 'granted' }), getPending: async () => ({ notifications: pending }), cancel: async () => { pending = []; }, schedule: async ({ notifications }) => { pending = notifications; } },
    Camera: { takePhoto: async () => ({ webPath: 'cam' }), chooseFromGallery: async () => ({ results: [{ webPath: 'lib' }] }) },
    Share: { share: async (s) => log.push(`share ${s.files[0]}`) },
    Files: { writeFile: async ({ path }) => ({ uri: `file:///cache/${path}` }), deleteFile: async ({ path }) => log.push(`delete ${path}`) },
    Geo: { getCurrentPosition: async () => ({ coords: { latitude: 41.9, longitude: -87.6 } }) },
    Scanner: { scanBarcode: async () => ({ ScanResult: '850001000011' }) },
    Secure: { get: async (k) => keychain.get(k) ?? null, set: async (k, v) => { keychain.set(k, v); }, remove: async (k) => keychain.delete(k) },
    Bio: { checkBiometry: async () => ({ isAvailable: false, deviceIsSecure: true }), authenticate: async (o) => log.push(`auth passcode=${o.allowDeviceCredential}`) },
    Sqlite: {
      createConnection: async () => {}, open: async () => {}, execute: async () => {},
      run: async ({ statement: s, values: v }) => { if (s.startsWith('insert')) rows.set(v[0], v[1]); else if (s.includes('where')) rows.delete(v[0]); else rows.clear(); },
      query: async ({ statement: s, values: v }) => ({ values: [...(platform === 'ios' ? [{ ios_columns: ['k', 'v'] }] : []), ...[...rows].filter(([k]) => (s.includes('k = ?') ? k === v[0] : k >= v[0] && k < v[1])).sort().map(([k, val]) => ({ k, v: val }))] }),
    },
    shrinkPhoto: async (u) => `small ${u}`, ...over,
  };
  return { n: device(platform, p), on, log, pending: () => pending };
}
const shape = (o) => Object.entries(o).filter(([k]) => k !== 'platform').flatMap(([k, v]) => (typeof v === 'object' ? Object.keys(v).map((x) => `${k}.${x}`) : [k])).sort();

test('phone and browser builds offer the same things', () => { assert.deepEqual(shape(phone('ios').n), shape(web)); assert.deepEqual(shape(phone('android').n), shape(web)); });
test('Android channel ids match what the server sends', () => assert.deepEqual(ANDROID_CHANNELS.map((c) => c.id).sort(), [...new Set(Object.values(CHANNELS))].sort()));
for (const platform of ['ios', 'android']) {
  test(`${platform}: local database`, async () => {
    const s = await phone(platform).n.store(); assert.equal(await s.get('none'), null);
    await s.set('q:2', { a: 2 }); await s.set('q:1', { a: 1 }); await s.set('z', 'x'); assert.deepEqual(await s.keys('q:'), ['q:1', 'q:2']); assert.deepEqual(await s.get('q:1'), { a: 1 });
    await s.del('q:1'); assert.deepEqual(await s.keys('q:'), ['q:2']); await s.clear(); assert.deepEqual(await s.keys(''), []);
  });
  test(`${platform}: push permission, token, rotation, opening a message, refusal`, async () => {
    const f = phone(platform), seen = [], opened = []; f.n.push.onToken((d) => seen.push(d.token)); f.n.push.onOpen((l) => opened.push(l)); await tick();
    assert.equal(await f.n.push.permission(), 'ask'); assert.deepEqual(await f.n.push.register(), { token: 'token-1' });
    assert.deepEqual(f.log, platform === 'android' ? ['channel shifts', 'channel stock', 'channel feed'] : []);
    f.on['Push.registration']({ value: 'token-2' }); assert.deepEqual(seen, ['token-1', 'token-2']);
    f.on['Push.pushNotificationActionPerformed']({ notification: { data: { link: '/inventory/1' } } }); f.on['Local.localNotificationActionPerformed']({}); assert.deepEqual(opened, ['/inventory/1', '/schedule']);
    const no = phone(platform); no.n = device(platform, { ...f, Push: { addListener: async () => {}, requestPermissions: async () => ({ receive: 'denied' }) } }); assert.equal(await no.n.push.register(), null);
  });
  test(`${platform}: passcode works when there is no face or fingerprint; a refusal is a no`, async () => {
    const f = phone(platform); assert.equal(await f.n.biometric.available(), true); assert.equal(await f.n.biometric.confirm('See pay'), true); assert.deepEqual(f.log, ['auth passcode=true']);
    assert.equal(await phone(platform, { Bio: { authenticate: async () => { throw new Error('cancel'); } } }).n.biometric.confirm('x'), false);
  });
  test(`${platform}: camera and photos, closed or refused`, async () => {
    const f = phone(platform); assert.equal(await f.n.scan(), '850001000011'); assert.equal(await f.n.pickPhoto('camera'), 'small cam'); assert.equal(await f.n.pickPhoto('library'), 'small lib');
    const bad = (m) => phone(platform, { Scanner: { scanBarcode: async () => { throw new Error(m); } }, Camera: { chooseFromGallery: async () => { throw new Error(m); } } }).n;
    assert.equal(await bad('User cancelled').scan(), null); await assert.rejects(bad('Permission denied').scan(), /camera_denied/); assert.equal(await bad('User cancelled').pickPhoto('library'), null);
  });
  test(`${platform}: shift reminders replace the old ones`, async () => {
    const f = phone(platform), r = (id) => ({ id, at: new Date(2e12), title: 'Shift soon', body: 'x' }); await f.n.reminders.set([r(1), r(2)]); await f.n.reminders.set([r(3)]);
    assert.deepEqual(f.pending().map((x) => [x.id, x.channelId]), [[3, platform === 'android' ? 'shifts' : undefined]]); await f.n.reminders.clear(); assert.equal(f.pending().length, 0);
  });
  test(`${platform}: a shared file does not stay on the phone; location; links; back button`, async () => {
    const f = phone(platform), got = []; await f.n.shareFile('hours.csv', 'eA==', 'text/csv'); assert.deepEqual(f.log, ['share file:///cache/hours.csv', 'delete hours.csv']);
    assert.deepEqual(await f.n.position(), { lat: 41.9, lng: -87.6 }); assert.equal(await phone(platform, { Geo: { getCurrentPosition: async () => { throw new Error('no'); } } }).n.position(), null);
    f.n.onApp({ resume() { got.push('resume'); }, back: () => false, link: (p) => got.push(p) }); f.on['App.appUrlOpen']({ url: 'https://staff.r4ckd.net/feed/reports?x=1' }); f.on['App.resume'](); assert.deepEqual(got, ['/feed/reports?x=1', 'resume']);
    if (platform === 'android') { f.on['App.backButton'](); assert.ok(f.log.includes('exit')); } else assert.equal(f.on['App.backButton'], undefined);
  });
}
