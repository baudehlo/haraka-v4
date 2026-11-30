import { expect, type Page, test } from '@playwright/test'
import { ALICE } from './global-setup.ts'

async function login(page: Page, hash = ''): Promise<void> {
  await page.goto(`/webmail/${hash}`)
  await page.getByLabel('Email address').fill(ALICE.username)
  await page.getByLabel('Password').fill(ALICE.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.app[data-status=ready]')).toBeAttached()
}

test('Settings → Connected apps lists an OAuth client in plain words and disconnects it', async ({ page }) => {
  await login(page, '#/settings')
  await page.getByRole('button', { name: 'Connected apps' }).click()
  const app = page.getByRole('listitem', { name: 'Assistant Desktop' })
  await expect(app.getByRole('heading', { name: 'Assistant Desktop' })).toBeVisible()
  await expect(app.getByRole('list', { name: 'Access' })).toHaveText(/Read mail\s*Send mail\s*Read calendars/)
  await expect(app).toContainText('last used today')
  page.once('dialog', (d) => d.dismiss())
  await app.getByRole('button', { name: 'Disconnect' }).click()
  await expect(app).toBeVisible()
  page.once('dialog', (d) => {
    expect(d.message()).toContain('Disconnect Assistant Desktop?')
    d.accept()
  })
  await app.getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.getByRole('status')).toContainText('Assistant Desktop disconnected')
  await expect(app).toHaveCount(0)
  await expect(page.getByText('No apps are connected.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('No apps are connected.')).toBeVisible()
})
