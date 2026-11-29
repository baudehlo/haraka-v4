import { defineConfig, devices } from '@playwright/test'

/** The filter editor against the suite with delivery: rules made in the webmail file real mail. */
export default defineConfig({
  testDir: '.',
  testMatch: '*.filters.ts',
  globalSetup: './global-setup.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: '../../test-results/filters-artifacts',
  use: { baseURL: process.env.FILTERS_SUITE_URL, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } }],
})
