import type { Native, Permission, Platform, PushDevice } from './types';

// Plugins are passed in so tests can run this file without a phone.
export interface Plugins {
  App: typeof import('@capacitor/app').App;
  Push: typeof import('@capacitor/push-notifications').PushNotifications;
  Local: typeof import('@capacitor/local-notifications').LocalNotifications;
  Camera: typeof import('@capacitor/camera').Camera;
  Share: typeof import('@capacitor/share').Share;
  Files: typeof import('@capacitor/filesystem').Filesystem;
  Geo: typeof import('@capacitor/geolocation').Geolocation;
  Scanner: typeof import('@capacitor/barcode-scanner').CapacitorBarcodeScanner;
  Secure: typeof import('@aparajita/capacitor-secure-storage').SecureStorage;
  Bio: typeof import('@aparajita/capacitor-biometric-auth').BiometricAuth;
  Sqlite: typeof import('@capacitor-community/sqlite').CapacitorSQLite;
  shrinkPhoto(url: string): Promise<string>;
}
/** Android notification channels, so people can switch each kind off in the phone's settings. Ids match the push service. */
export const ANDROID_CHANNELS = [{ id: 'shifts', name: 'Shifts' }, { id: 'stock', name: 'Stock alerts' }, { id: 'feed', name: 'Team feed' }];
const said = (s: string): Permission => (s === 'granted' ? 'granted' : s === 'denied' ? 'denied' : 'ask');
const denied = (e: unknown) => /denied|permission/i.test(e instanceof Error ? e.message : String(e));

export function device(platform: Exclude<Platform, 'web'>, p: Plugins): Native {
  const database = 'staff';
  const tokenSeen: ((d: PushDevice) => void)[] = [];
  let listening = false, waiting: ((d: PushDevice | null) => void) | null = null;
  const listen = async () => {
    if (listening) return; listening = true;
    await p.Push.addListener('registration', (t) => { waiting?.({ token: t.value }); waiting = null; tokenSeen.forEach((f) => f({ token: t.value })); });    // also fires when the phone rotates its token
    await p.Push.addListener('registrationError', () => { waiting?.(null); waiting = null; });
  };
  return {
    platform,
    async store() {
      await p.Sqlite.createConnection({ database, version: 1, encrypted: false, mode: 'no-encryption', readonly: false }).catch(() => undefined);   // already open after a page reload
      await p.Sqlite.open({ database, readonly: false });
      await p.Sqlite.execute({ database, statements: 'create table if not exists kv (k text primary key, v text not null);', readonly: false });
      const run = async (statement: string, values: string[]) => { await p.Sqlite.run({ database, statement, values, readonly: false }); };
      // iOS returns the column names as an extra first row
      const rows = async (statement: string, values: string[]) => ((await p.Sqlite.query({ database, statement, values, readonly: false })).values ?? []).filter((r) => !('ios_columns' in r)) as { k: string; v: string }[];
      return {
        get: async (k) => { const r = (await rows('select k, v from kv where k = ?', [k]))[0]; return r ? JSON.parse(r.v) : null; },
        set: (k, v) => run('insert or replace into kv (k, v) values (?, ?)', [k, JSON.stringify(v)]),
        del: (k) => run('delete from kv where k = ?', [k]),
        keys: async (prefix) => (await rows('select k, v from kv where k >= ? and k < ? order by k', [prefix, prefix + '\uffff'])).map((r) => r.k),
        clear: () => run('delete from kv', []),
      };
    },
    secure: {
      get: async (k) => { const v = await p.Secure.get(k); return typeof v === 'string' ? v : null; },
      set: (k, v) => p.Secure.set(k, v),
      del: async (k) => { await p.Secure.remove(k); },
    },
    biometric: {
      async available() { const c = await p.Bio.checkBiometry(); return c.isAvailable || c.deviceIsSecure; },
      async confirm(reason) { try { await p.Bio.authenticate({ reason, allowDeviceCredential: true, androidTitle: reason }); return true; } catch { return false; } },
    },
    async scan() {
      try { return (await p.Scanner.scanBarcode({ hint: 17, scanInstructions: 'Point the camera at a barcode', scanButton: false })).ScanResult || null; }
      catch (e) { if (denied(e)) throw new Error('camera_denied'); return null; }
    },
    async pickPhoto(source) {
      try {
        const one = source === 'camera' ? await p.Camera.takePhoto({ quality: 82, targetWidth: 1600, targetHeight: 1600 }) : (await p.Camera.chooseFromGallery({ quality: 82, limit: 1 })).results[0];   // the system photo picker: no library permission
        return one?.webPath ? await p.shrinkPhoto(one.webPath) : null;
      } catch (e) { if (denied(e)) throw new Error('camera_denied'); return null; }
    },
    push: {
      permission: async () => said((await p.Push.checkPermissions()).receive),
      async register() {
        await listen();
        if ((await p.Push.requestPermissions()).receive !== 'granted') return null;
        if (platform === 'android') for (const c of ANDROID_CHANNELS) await p.Push.createChannel({ ...c, importance: 4, visibility: 0 });
        return new Promise((ok) => { waiting = ok; setTimeout(() => { waiting?.(null); waiting = null; }, 15_000); void p.Push.register(); });
      },
      async unregister() { await p.Push.unregister().catch(() => undefined); },
      onToken: (cb) => { tokenSeen.push(cb); void listen(); },
      onOpen: (cb) => {
        void p.Push.addListener('pushNotificationActionPerformed', (a) => { const d = a.notification.data as { link?: string } | undefined; if (d?.link) cb(d.link); });
        void p.Local.addListener('localNotificationActionPerformed', () => cb('/schedule'));
      },
    },
    reminders: {
      async set(list) {
        if ((await p.Local.requestPermissions()).display !== 'granted') return false;
        const old = await p.Local.getPending();
        if (old.notifications.length) await p.Local.cancel({ notifications: old.notifications.map((n) => ({ id: n.id })) });
        if (list.length) await p.Local.schedule({ notifications: list.map((r) => ({ id: r.id, title: r.title, body: r.body, schedule: { at: r.at }, ...(platform === 'android' ? { channelId: 'shifts' } : {}) })) });
        return true;
      },
      async clear() { const old = await p.Local.getPending(); if (old.notifications.length) await p.Local.cancel({ notifications: old.notifications.map((n) => ({ id: n.id })) }); },
    },
    async position() { try { const c = await p.Geo.getCurrentPosition({ timeout: 8000, maximumAge: 60_000 }); return { lat: c.coords.latitude, lng: c.coords.longitude }; } catch { return null; } },
    async shareFile(name, data) {
      const directory = 'CACHE' as import('@capacitor/filesystem').Directory;
      const { uri } = await p.Files.writeFile({ path: name, data, directory });
      try { await p.Share.share({ files: [uri] }); } catch { /* closed without sharing */ } finally { await p.Files.deleteFile({ path: name, directory }).catch(() => undefined); }
      return true;
    },
    onApp(cb) {
      void p.App.addListener('resume', () => cb.resume());
      addEventListener('online', () => cb.resume());
      void p.App.addListener('appUrlOpen', ({ url }) => { const u = new URL(url); cb.link(u.pathname + u.search); });
      if (platform === 'android') void p.App.addListener('backButton', () => { if (!cb.back()) void p.App.exitApp(); });
    },
  };
}
