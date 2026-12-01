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

test('shell: app rail, search scoped to the app, the sidebar toggle is remembered, labelled toolbar', async ({
  page,
}) => {
  await login(page)
  const apps = page.getByRole('navigation', { name: 'Apps' })
  await expect(apps.getByRole('tab', { name: 'Mail' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('searchbox', { name: 'Search mail' })).toBeVisible()
  await expect(page.getByRole('toolbar').getByRole('button', { name: 'Archive' })).toBeVisible()
  await expect(page.getByRole('toolbar').getByText('Archive')).toBeVisible()
  await apps.getByRole('tab', { name: 'Contacts' }).click()
  await expect(page.getByRole('searchbox', { name: 'Search contacts' })).toBeVisible()
  await page.keyboard.press('/')
  await expect(page.getByRole('searchbox', { name: 'Search contacts' })).toBeFocused()
  await page.keyboard.press('Escape')
  // the app name is a switcher
  await page.getByRole('button', { name: 'Contacts', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Mail' }).click()
  await expect(page.getByRole('searchbox', { name: 'Search mail' })).toBeVisible()

  await page.getByRole('button', { name: 'Hide the sidebar' }).click()
  await expect(page.locator('.sidebar')).toBeHidden()
  await page.reload()
  await expect(page.locator('.row:not(.placeholder)').first()).toBeVisible()
  await expect(page.locator('.sidebar')).toBeHidden()
  await page.getByRole('button', { name: 'Show the sidebar' }).click()
  await expect(page.locator('[data-role=inbox]')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('webmail.sidebar'))).toBe(null)

  // appearance from the account menu
  await page.getByRole('button', { name: /^Account / }).click()
  await page.getByRole('menuitem', { name: 'Appearance' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Dark' }).click()
  expect(await bg(page)).toBe('rgb(23, 25, 28)')
  await page.getByRole('button', { name: /^Account / }).click()
  await page.getByRole('menuitem', { name: 'Appearance' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Match the system' }).click()
})

test('empty states say what is missing; a long folder list can be filtered', async ({ page }) => {
  await login(page)
  await page.getByRole('tab', { name: 'Flagged' }).click()
  await expect(page.locator('.empty')).toHaveText('No flagged messages')
  await expect(page.locator('.empty svg')).toBeVisible()
  await page.getByRole('tab', { name: 'All' }).click()
  for (const name of ['One', 'Two', 'Three']) {
    page.once('dialog', (d) => d.accept(`Project ${name}`))
    await page.getByRole('button', { name: 'New folder' }).click()
    await expect(page.locator(`[data-mailbox="Project ${name}"]`)).toBeVisible()
  }
  const find = page.getByRole('searchbox', { name: 'Find a folder' })
  await find.fill('two')
  await expect(page.locator('.folder')).toHaveCount(1)
  await expect(page.locator('[data-mailbox="Project Two"]')).toBeVisible()
  await find.fill('')
  await expect(page.locator('[data-role=inbox]')).toBeVisible()
})
