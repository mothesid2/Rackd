// Rackd POS Preview: the same register as a separate app, for looking at a build before it reaches a store.
// It has its own data folder with sample data, no way to reach the cloud, and its own update feed.
// Imported first in index.ts, so the folder and the blocks are in place before anything else runs.
import fs from 'fs';
import net from 'net';
import path from 'path';

let flag: boolean | null = null;
export function isPreview(): boolean {
  if (flag !== null) return flag;
  flag = process.env.RACKD_PREVIEW === '1';
  if (flag) return true;
  try {
    const { app } = require('electron') as typeof import('electron');
    flag = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).rackdPreview === true;
  } catch { /* no app around it, such as a script */ }
  return flag;
}

const NO_NETWORK = 'Rackd POS Preview does not connect to anything.';

/** Second line of defence: the cloud settings are already empty in a preview, and no other code can open a connection either. */
function blockNetwork(): void {
  globalThis.fetch = () => Promise.reject(new Error(NO_NETWORK));
  net.Socket.prototype.connect = function blocked(this: net.Socket) {
    process.nextTick(() => this.destroy(new Error(NO_NETWORK))); // after the caller has attached its error handler
    return this;
  } as typeof net.Socket.prototype.connect;
  const { app, session } = require('electron') as typeof import('electron');
  void app.whenReady().then(() => {
    // pages only; the updater uses a session of its own
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, done) => done({ cancel: true }));
  });
}

if (isPreview()) {
  const { app } = require('electron') as typeof import('electron');
  app.setName('Rackd POS Preview');
  app.setPath('userData', path.join(app.getPath('appData'), 'Rackd POS Preview'));
  if (process.platform === 'win32') app.setAppUserModelId('com.rackd.pos.preview');
  blockNetwork();
}

const BADGE = `(() => { if (document.getElementById('rackd-preview')) return; const d = document.createElement('div'); d.id = 'rackd-preview';
  d.textContent = 'PREVIEW, sample data' + (location.pathname.includes('/login/') ? '. PINs: Alex 1111, Morgan 2222, Casey 3333' : '');
  d.style.cssText = 'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483647;background:#5b21b6;color:#fff;font:700 12px system-ui,sans-serif;padding:3px 14px;border-radius:0 0 8px 8px;pointer-events:none';
  document.body.appendChild(d); })()`;
export function attachPreviewBadge(win: Electron.BrowserWindow): void {
  if (!isPreview()) return;
  win.on('page-title-updated', (e) => e.preventDefault());
  win.setTitle('Rackd POS Preview (sample data)');
  win.webContents.on('did-finish-load', () => { win.webContents.executeJavaScript(BADGE).catch(() => { /* page changed */ }); });
}
