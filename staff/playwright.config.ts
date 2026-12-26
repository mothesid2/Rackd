import { defineConfig } from '@playwright/test';
// Uses the Chrome already on this computer. Set PW_CHANNEL= to use Playwright's own browser (CI does).
const channel = process.env.PW_CHANNEL === undefined ? 'chrome' : process.env.PW_CHANNEL || undefined;
export default defineConfig({
  testDir: './e2e', timeout: 45_000, expect: { timeout: 8_000 }, workers: 3, fullyParallel: true, reporter: [['list']],
  use: { channel, viewport: { width: 390, height: 844 }, hasTouch: true, actionTimeout: 8_000, locale: 'en-US' },
});
