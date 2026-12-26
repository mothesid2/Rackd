import { spawn } from 'node:child_process';
import { test as base } from '@playwright/test';
export { expect, type Browser, type Page } from '@playwright/test';

// Each worker gets its own demo server and database, so the files can run side by side.
export const test = base.extend<object, { site: string }>({
  site: [async ({}, use, info) => {
    const port = 3120 + info.parallelIndex, p = spawn(process.execPath, ['dev/server.mjs'], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise<void>((ok, bad) => { p.stdout.on('data', (d) => { if (String(d).includes('demo on')) ok(); }); p.on('exit', () => bad(new Error('demo server stopped'))); });
    await use(`http://localhost:${port}`); p.removeAllListeners('exit'); p.kill();
  }, { scope: 'worker', auto: true, timeout: 60_000 }],
  baseURL: async ({ site }, use) => use(site),
});
