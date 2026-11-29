import { defineConfig, devices } from '@playwright/test'

/** The webmail against the real suite server (s-server + s-jmap), not the fake. `npm run e2e:suite`. */
export default defineConfig({
  testDir: '.',
  testMatch: '*.suite.ts',
  globalSetup: './global-setup.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: '../../test-results/suite-artifacts',
  use: { baseURL: process.env.WEBMAIL_SUITE_URL, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } }],
})
