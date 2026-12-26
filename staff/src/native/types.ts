// Everything the app needs from the phone. The web build and the phone build each provide all of it (test/native.test.mjs
// checks both), so screens never ask which platform they run on.
export type Platform = 'ios' | 'android' | 'web';
/** App data on the phone: SQLite on iOS and Android, IndexedDB in a browser. Values are JSON. */
export interface Store {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** Keys that start with prefix, in order. */
  keys(prefix: string): Promise<string[]>;
  clear(): Promise<void>;
}
/** Sign-in tokens: Keychain on iOS, Keystore-backed encryption on Android, an encrypted value with a non-exportable key in a browser. */
export interface SecureStore { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; del(key: string): Promise<void> }
export interface PushDevice { token: string; p256dh?: string; auth?: string }
export type Permission = 'granted' | 'denied' | 'ask' | 'unavailable';
export interface Reminder { id: number; at: Date; title: string; body: string }
export interface Native {
  platform: Platform;
  store(): Promise<Store>;
  secure: SecureStore;
  /** Face ID, fingerprint or the phone's passcode. */
  biometric: { available(): Promise<boolean>; confirm(reason: string): Promise<boolean> };
  /** Null when the person closed the camera; throws 'camera_denied' or 'camera_unavailable'. */
  scan(): Promise<string | null>;
  /** A photo as JPEG, PNG or WebP bytes in base64. Null when nothing was picked. */
  pickPhoto(source: 'camera' | 'library'): Promise<string | null>;
  push: { permission(): Promise<Permission>; register(vapidPublicKey?: string): Promise<PushDevice | null>; unregister(): Promise<void>; onToken(cb: (d: PushDevice) => void): void; onOpen(cb: (link: string) => void): void };
  reminders: { set(list: Reminder[]): Promise<boolean>; clear(): Promise<void> };
  /** Current position, once. Null when the person said no. */
  position(): Promise<{ lat: number; lng: number } | null>;
  /** Hands a file to the phone's share sheet. False when there is none. */
  shareFile(name: string, base64: string, type: string): Promise<boolean>;
  /** back: handle Android's back button, return false to leave the app. link: the app was opened from a link. */
  onApp(cb: { resume(): void; back(): boolean; link(path: string): void }): void;
}
