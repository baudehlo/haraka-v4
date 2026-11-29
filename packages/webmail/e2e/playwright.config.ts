import { defineConfig, devices } from '@playwright/test'

/** Port range 26000–26999 belongs to s-webmail on the shared build machine. */
const PORT = Number(process.env.WEBMAIL_E2E_PORT ?? 26090)

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: '../test-results/e2e.json' }]],
  outputDir: '../test-results/artifacts',
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  webServer: {
    command: `node test/support/dev-server.ts --port ${PORT} --count 60 --test-hooks`,
    cwd: '..',
    url: `http://127.0.0.1:${PORT}/webmail/config.json`,
    reuseExistingServer: false,
    stdout: 'ignore',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } }],
})
