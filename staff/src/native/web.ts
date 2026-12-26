import type { Native, Permission, PushDevice, Store } from './types';

const DB = 'rackd-staff';
let opening: Promise<IDBDatabase> | null = null;
const open = () => (opening ??= new Promise((ok, bad) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('secure'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => { opening = null; bad(r.error); };
}));
async function tx<T>(name: 'kv' | 'secure', mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((ok, bad) => { const t = db.transaction(name, mode), q = run(t.objectStore(name)); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => bad(t.error); });
}
const store: Store = {
  get: async (k) => (await tx('kv', 'readonly', (s) => s.get(k))) ?? null,
  set: async (k, v) => { await tx('kv', 'readwrite', (s) => s.put(v, k)); },
  del: async (k) => { await tx('kv', 'readwrite', (s) => s.delete(k)); },
  keys: async (p) => (await tx('kv', 'readonly', (s) => s.getAllKeys(IDBKeyRange.bound(p, p + '\uffff')))) as string[],
  clear: async () => { await tx('kv', 'readwrite', (s) => s.clear()); },
};
async function secretKey(): Promise<CryptoKey> {
  const have = await tx('secure', 'readonly', (s) => s.get('key')) as CryptoKey | undefined;
  if (have) return have;
  const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await tx('secure', 'readwrite', (s) => s.add(made, 'key')).catch(() => undefined);            // another tab may have been first
  return await tx('secure', 'readonly', (s) => s.get('key')) as CryptoKey;
}
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

type Detector = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };
async function scan(): Promise<string | null> {
  const D = (window as { BarcodeDetector?: new () => Detector }).BarcodeDetector;
  if (!D || !navigator.mediaDevices) throw new Error('camera_unavailable');
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { throw new Error('camera_denied'); }
  const box = document.createElement('dialog'), video = document.createElement('video'), close = document.createElement('button');
  box.className = 'scanner'; box.setAttribute('aria-label', 'Scan a barcode'); video.playsInline = true; video.muted = true; video.srcObject = stream; close.textContent = 'Close'; close.className = 'btn';
  box.append(video, close); document.body.append(box); box.showModal();
  const detector = new D();
  try {
    await video.play();
    return await new Promise((ok) => {
      let on = true; const end = (v: string | null) => { on = false; ok(v); };
      close.onclick = () => end(null); box.addEventListener('close', () => end(null));
      const look = async () => { if (!on) return; const hit = (await detector.detect(video).catch(() => []))[0]; if (hit) end(hit.rawValue); else setTimeout(look, 150); };
      void look();
    });
  } finally { stream.getTracks().forEach((t) => t.stop()); box.remove(); }
}
/** Scales a picture down and drops its hidden data (place, camera) on the way. */
async function smaller(file: Blob): Promise<string> {
  const img = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82).split(',')[1];
}
export const shrinkPhoto = async (url: string) => smaller(await (await fetch(url)).blob());

const registration = async () => ('serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined);
const toDevice = (s: PushSubscription): PushDevice => { const j = s.toJSON(); return { token: s.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth }; };

export const web: Native = {
  platform: 'web',
  store: async () => store,
  secure: {
    async get(k) {
      const v = await tx('secure', 'readonly', (s) => s.get(k)) as { iv: BufferSource; data: ArrayBuffer } | undefined;
      if (!v) return null;
      try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: v.iv }, await secretKey(), v.data)); } catch { return null; }
    },
    async set(k, value) {
      const iv = crypto.getRandomValues(new Uint8Array(12)), data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await secretKey(), new TextEncoder().encode(value));
      await tx('secure', 'readwrite', (s) => s.put({ iv, data }, k));
    },
    async del(k) { await tx('secure', 'readwrite', (s) => s.delete(k)); },
  },
  biometric: { available: async () => false, confirm: async () => false },       // a browser asks for the password instead
  scan,
  pickPhoto: (source) => new Promise((ok) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; if (source === 'camera') i.capture = 'environment';
    i.onchange = () => { const f = i.files?.[0]; ok(f ? smaller(f) : null); }; i.addEventListener('cancel', () => ok(null)); i.click();
  }),
  push: {
    async permission(): Promise<Permission> {
      if (!('Notification' in window) || !('PushManager' in window)) return 'unavailable';
      if (/iPhone|iPad/.test(navigator.userAgent) && !isStandalone()) return 'unavailable';      // iOS allows it only from the Home Screen
      return Notification.permission === 'default' ? 'ask' : Notification.permission;
    },
    async register(key) {
      const reg = await registration();
      if (!reg || !key || (await Notification.requestPermission()) !== 'granted') return null;
      return toDevice(await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    },
    async unregister() { await (await (await registration())?.pushManager.getSubscription())?.unsubscribe(); },
    onToken: () => undefined,
    onOpen: (cb) => { navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.open) cb(String(e.data.open)); }); },
  },
  reminders: { set: async () => false, clear: async () => undefined },            // no scheduled notifications in browsers; the server's pushes still come
  position: () => new Promise((ok) => (navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { timeout: 8000, maximumAge: 60_000 }) : ok(null))),
  async shareFile(name, data, type) {
    const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type });
    if (!navigator.canShare?.({ files: [file] })) return false;
    await navigator.share({ files: [file] }).catch(() => undefined); return true;
  },
  onApp(cb) { document.addEventListener('visibilitychange', () => { if (!document.hidden) cb.resume(); }); addEventListener('online', () => cb.resume()); },
};

