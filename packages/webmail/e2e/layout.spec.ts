import { expect, test } from '@playwright/test'
import { login, reset, rows } from './support.ts'

test.beforeEach(async ({ request }) => reset(request))

const bg = (page: import('@playwright/test').Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor)

test('dark mode follows the system, and the setting overrides it', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await login(page)
  expect(await bg(page)).toBe('rgb(23, 25, 28)')
  await page.goto('/webmail/#/settings/appearance')
  await page.getByLabel('Light').check()
  expect(await bg(page)).toBe('rgb(255, 255, 255)')
  await page.reload()
  await expect(page.getByLabel('Light')).toBeChecked()
  expect(await bg(page)).toBe('rgb(255, 255, 255)')
  await page.goto('/webmail/#/settings/appearance')
  await page.getByLabel('Match the system').check()
  expect(await bg(page)).toBe('rgb(23, 25, 28)')
})

test('mobile: one pane at a time, folders in a drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  await expect(page.locator('.sidebar')).not.toBeInViewport()
  await page.getByRole('button', { name: 'Folders' }).click()
  await expect(page.locator('.sidebar')).toBeInViewport()
  await page.locator('[data-role=archive] .folder-link').click()
  await expect(page.locator('.sidebar')).not.toBeInViewport()
  await rows(page).first().click()
  await expect(page.locator('.thread-subject')).toBeVisible()
  await expect(page.locator('.list')).toBeHidden()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.locator('.list')).toBeVisible()
})
