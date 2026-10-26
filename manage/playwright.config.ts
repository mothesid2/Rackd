import { defineConfig, devices } from '@playwright/test';

// Drives the Google Chrome already installed on the machine (channel "chrome"). Set PW_CHANNEL= to use bundled Chromium.
const channel = process.env.PW_CHANNEL === undefined ? 'chrome' : process.env.PW_CHANNEL || undefined;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:3112', channel, serviceWorkers: 'allow' },
  webServer: { command: 'node e2e/serve.mjs', url: 'http://localhost:3112/', reuseExistingServer: !process.env.CI, timeout: 30_000 },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], channel } }],
});
