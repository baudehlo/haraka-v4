import { expect, test } from '@playwright/test'
import { ALICE } from './global-setup.ts'

const rows = (page: import('@playwright/test').Page) => page.locator('.row:not(.placeholder)')

test.describe.configure({ mode: 'serial' })

async function login(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/webmail/')
  await page.getByLabel('Email address').fill(ALICE.username)
  await page.getByLabel('Password').fill(ALICE.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.app[data-status=ready]')).toBeAttached()
}

test('sign in over Basic and list the seeded inbox', async ({ page }) => {
  await page.goto('/webmail/')
  await page.getByLabel('Email address').fill(ALICE.username)
  await page.getByLabel('Password').fill('wrong')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password')
  await login(page)
  await expect(rows(page).first().locator('.subject')).toHaveText('Suite message 29')
  await expect(page.locator('[data-role=inbox] .count')).toHaveText('5')
})

test('read a message: marked read, hostile HTML neutralised', async ({ page }) => {
  await login(page)
  await rows(page).filter({ hasText: 'Suite message 29' }).click()
  await expect(page.locator('.plain-body')).toContainText('Body of suite message 29')
  await expect(page.locator('[data-role=inbox] .count')).toHaveText('4')
  await page.getByLabel('Search mail').fill('subject:"Hostile HTML"')
  await expect(rows(page)).toHaveCount(1)
  await rows(page).first().click()
  const body = page.frameLocator('.html-body iframe')
  await expect(body.locator('a')).toHaveAttribute('rel', 'noopener noreferrer')
  expect(await body.locator('script').count()).toBe(0)
  await expect(page.getByRole('button', { name: 'Load images' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined()
})

test('flag, archive with undo, and the change survives a reload', async ({ page }) => {
  await login(page)
  const target = rows(page).filter({ hasText: 'Suite message 28' })
  await target.click()
  await page.keyboard.press('s')
  await expect(target.locator('.flag')).toBeVisible()
  await page.keyboard.press('e')
  await expect(page.getByRole('status')).toContainText('Archived')
  await expect(rows(page).filter({ hasText: 'Suite message 28' })).toHaveCount(0)
  await page.reload()
  await login(page)
  await expect(rows(page).filter({ hasText: 'Suite message 28' })).toHaveCount(0)
  await page.locator('[data-role=archive] .folder-link').click()
  await expect(rows(page).filter({ hasText: 'Suite message 28' }).locator('.flag')).toBeVisible()
})

test('compose and send: the message lands in Sent', async ({ page }) => {
  await login(page)
  await page.keyboard.press('c')
  const compose = page.getByRole('region', { name: 'Compose' })
  await compose.locator('input[name=to]').fill('bob@suite.test')
  await compose.locator('input[name=subject]').fill('From the suite webmail')
  await compose.getByLabel('Message').fill('Sent through JMAP submission.')
  await compose.getByRole('button', { name: 'Send' }).click()
  await page.getByRole('button', { name: 'Undo send' }).waitFor()
  await expect(page.getByRole('status')).toContainText('Message sent', { timeout: 20_000 })
  await page.keyboard.press('g')
  await page.keyboard.press('s')
  await expect(rows(page).first().locator('.subject')).toHaveText('From the suite webmail')
})

test('folders and search operators against the real query engine', async ({ page }) => {
  await login(page)
  page.once('dialog', (d) => d.accept('Projects'))
  await page.getByRole('button', { name: 'New folder' }).click()
  await expect(page.locator('[data-mailbox=Projects]')).toBeVisible()
  await rows(page).filter({ hasText: 'Suite message 27' }).dragTo(page.locator('[data-mailbox=Projects]'))
  await expect(page.getByRole('status')).toContainText('to Projects')
  await page.getByLabel('Search mail').fill('from:carol')
  await expect(rows(page).first()).toBeVisible()
  for (const f of await rows(page).locator('.from').allTextContents()) expect(f).toBe('Carol Danvers')
  await page.getByLabel('Search mail').fill('in:projects')
  await expect(rows(page)).toHaveCount(1)
})
