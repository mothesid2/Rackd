// Interfaces a native wrapper (Capacitor) would implement. Web implementations live next to them; see docs/native-wrapper.md.
// Rule: application code never touches navigator.serviceWorker, Notification, PushManager, navigator.wakeLock,
// navigator.share, navigator.vibrate, localStorage or beforeinstallprompt directly. It uses these adapters.

export interface PushSubscriptionJson { endpoint: string; keys: { p256dh: string; auth: string } }

export type PushSupport =
  | { supported: true }
  | { supported: false; reason: 'no_service_worker' | 'no_push_manager' | 'no_notification' | 'ios_needs_install' | 'ios_too_old' | 'denied' };

export interface PushAdapter {
  /** Can this device receive web push right now, and if not, why (so the UI can explain instead of failing silently). */
  support(): PushSupport;
  /** MUST be called from a user gesture. Asks permission and subscribes. */
  subscribe(vapidPublicKey: string): Promise<PushSubscriptionJson>;
  current(): Promise<PushSubscriptionJson | null>;
  unsubscribe(): Promise<void>;
}

export interface StorageAdapter {
  /** Never throws: storage can be blocked (private mode, partitioned storage, wrapper without it). */
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface HapticsAdapter { tap(): void; success(): void; warning(): void }
export interface ShareAdapter { canShare(): boolean; share(data: { title?: string; text?: string; url?: string }): Promise<boolean> }

export interface WakeLockAdapter {
  supported(): boolean;
  /** Holds the screen awake; re-acquires itself when the page becomes visible again. */
  acquire(): Promise<void>;
  release(): Promise<void>;
  active(): boolean;
}

export interface InstallAdapter {
  /** True when running as an installed app (display-mode standalone / iOS standalone). */
  isStandalone(): boolean;
  platform(): 'ios' | 'android' | 'desktop' | 'other';
  /** An install prompt is available (Chromium beforeinstallprompt captured). */
  canPrompt(): boolean;
  prompt(): Promise<'accepted' | 'dismissed' | 'unavailable'>;
  /** iOS Safari in a normal tab: show the Add to Home Screen steps. */
  needsIosInstructions(): boolean;
  onChange(cb: () => void): () => void;
}

export interface ServiceWorkerAdapter {
  supported(): boolean;
  register(url: string, scope: string): Promise<void>;
  /** Calls back when a new worker is installed and waiting. */
  onUpdateReady(cb: () => void): () => void;
  /** Activate the waiting worker and reload once it takes control. */
  applyUpdate(): void;
  /** Tell the active worker something (e.g. purge menu cache after a realtime event, clear caches on logout). */
  post(message: { type: 'PURGE_MENU' } | { type: 'CLEAR_ALL' }): void;
}

export interface NetworkAdapter { online(): boolean; onChange(cb: (online: boolean) => void): () => void }

export interface Platform {
  push: PushAdapter; storage: StorageAdapter; haptics: HapticsAdapter; share: ShareAdapter;
  wakeLock: WakeLockAdapter; install: InstallAdapter; serviceWorker: ServiceWorkerAdapter; network: NetworkAdapter;
}
