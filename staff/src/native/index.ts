import { Capacitor } from '@capacitor/core';
import type { Native } from './types';
import { shrinkPhoto, web } from './web';

export async function native(): Promise<Native> {
  if (!Capacitor.isNativePlatform()) return web;
  const [{ device }, a, b, c, d, e, f, g, h, i, j, k] = await Promise.all([import('./device'), import('@capacitor/app'), import('@capacitor/push-notifications'), import('@capacitor/local-notifications'), import('@capacitor/camera'),
    import('@capacitor/share'), import('@capacitor/filesystem'), import('@capacitor/geolocation'), import('@capacitor/barcode-scanner'), import('@aparajita/capacitor-secure-storage'), import('@aparajita/capacitor-biometric-auth'), import('@capacitor-community/sqlite')]);
  return device(Capacitor.getPlatform() as 'ios' | 'android', { App: a.App, Push: b.PushNotifications, Local: c.LocalNotifications, Camera: d.Camera, Share: e.Share, Files: f.Filesystem, Geo: g.Geolocation,
    Scanner: h.CapacitorBarcodeScanner, Secure: i.SecureStorage, Bio: j.BiometricAuth, Sqlite: k.CapacitorSQLite, shrinkPhoto });
}
