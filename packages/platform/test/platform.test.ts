// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllCaches } from '../src';
import { install, push, storage, wakeLock } from '../src/web';

const setUa = (ua: string, extra: Record<string, unknown> = {}) => {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
  for (const [k, v] of Object.entries(extra)) Object.defineProperty(navigator, k, { value: v, configurable: true });
};
const IOS = (v: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v.split('_')[0]}.0 Mobile/15E148 Safari/604.1`;
const setStandalone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && q.includes('standalone'), addEventListener() {}, removeEventListener() {} })) as never;
};

beforeEach(() => {
  Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
  (window as any).PushManager = class {};
  (window as any).Notification = { permission: 'default', requestPermission: vi.fn() };
  setStandalone(false);
});
afterEach(() => vi.restoreAllMocks());

describe('push support explains itself instead of failing silently', () => {
  it('iOS Safari tab: needs install first', () => {
    setUa(IOS('17_2'));
    expect(push.support()).toEqual({ supported: false, reason: 'ios_needs_install' });
  });
  it('iOS older than 16.4 is too old even when installed', () => {
    setUa(IOS('16_3')); setStandalone(true);
    expect(push.support()).toEqual({ supported: false, reason: 'ios_too_old' });
  });
  it('installed iOS 16.4+ is supported', () => {
    setUa(IOS('16_4')); setStandalone(true);
    expect(push.support()).toEqual({ supported: true });
  });
  it('denied permission is reported, android chrome is supported', () => {
    setUa('Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36');
    expect(push.support()).toEqual({ supported: true });
    (window as any).Notification.permission = 'denied';
    expect(push.support()).toEqual({ supported: false, reason: 'denied' });
  });
  it('subscribe refuses outside a supported state', async () => {
    setUa(IOS('17_2'));
    await expect(push.subscribe('AAAA')).rejects.toThrow('ios_needs_install');
  });
});

describe('install', () => {
  it('shows iOS instructions only in non-standalone Safari', () => {
    setUa(IOS('17_2'));
    expect(install.needsIosInstructions()).toBe(true);
    setStandalone(true);
    expect(install.needsIosInstructions()).toBe(false);
    setStandalone(false);
    setUa(IOS('17_2').replace('Safari/604.1', 'CriOS/120 Safari/604.1'));
    expect(install.needsIosInstructions()).toBe(false);
  });
  it('captures beforeinstallprompt and prompts once', async () => {
    setUa('Mozilla/5.0 (Linux; Android 14) Chrome/120');
    expect(install.canPrompt()).toBe(false);
    const ev: any = new Event('beforeinstallprompt', { cancelable: true });
    ev.prompt = vi.fn(async () => undefined); ev.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(install.canPrompt()).toBe(true);
    expect(await install.prompt()).toBe('accepted');
    expect(install.canPrompt()).toBe(false);
    expect(await install.prompt()).toBe('unavailable');
  });
});

describe('storage', () => {
  it('never throws when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(storage.get('a')).toBeNull();
    expect(() => storage.set('a', 'b')).not.toThrow();
  });
});

describe('wake lock', () => {
  it('re-acquires after the page returns from hidden', async () => {
    let released: (() => void) | null = null;
    const request = vi.fn(async () => ({ addEventListener: (_: string, f: () => void) => { released = f; }, release: async () => undefined }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    await wakeLock.acquire();
    expect(request).toHaveBeenCalledTimes(1);
    expect(wakeLock.active()).toBe(true);
    released!();                                              // the browser drops the lock when the tab is hidden
    expect(wakeLock.active()).toBe(false);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve(); await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
    await wakeLock.release();
    expect(wakeLock.active()).toBe(false);
  });
});

describe('clearAllCaches', () => {
  it('deletes every runtime cache but keeps the public precache', async () => {
    const del = vi.fn(async () => true);
    (globalThis as any).caches = { keys: async () => ['rackd-menu-v1', 'rackd-snapshots-v1', 'workbox-precache-v2-https://x/', 'anything-else'], delete: del };
    await clearAllCaches();
    expect(del.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['anything-else', 'rackd-menu-v1', 'rackd-snapshots-v1']);
  });
});
