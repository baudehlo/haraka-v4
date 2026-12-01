import { expect, type Page, test } from '@playwright/test'
import { ALICE } from '../suite/global-setup.ts'

test.describe.configure({ mode: 'serial' })

const OUT = new URL('../../../../docs/u-webmail/shots/', import.meta.url).pathname
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}${name}.png` })

async function login(page: Page, hash = ''): Promise<void> {
  await page.goto(`/webmail/${hash}`)
  await page.getByLabel('Email address').fill(ALICE.username)
  await page.getByLabel('Password').fill(ALICE.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.app[data-status=ready]')).toBeAttached()
}

test('context menus', async ({ page }) => {
  await login(page)
  await expect(page.locator('.row:not(.placeholder)').first()).toBeVisible()
  const row = page.locator('.row', { hasText: 'Suite message 27' })
  const box = (await row.boundingBox()) as { x: number; y: number }
  await page.mouse.click(box.x + 180, box.y + 30, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to', exact: true }).hover()
  await shot(page, 'step1-row-menu')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await row.click()
  await page
    .locator('.message-head')
    .last()
    .click({ button: 'right', position: { x: 90, y: 16 } })
  await shot(page, 'step1-sender-menu')
  await page.keyboard.press('Escape')
  await page.goto('/webmail/#/calendar/week/2026-12-14')
  await expect(page.locator('.calendar[data-status=ready]')).toBeVisible()
  await page.locator('.cal-item').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Colour', exact: true }).hover()
  await shot(page, 'step1-calendar-menu')
})

test('app shell', async ({ page }) => {
  await login(page)
  await expect(page.locator('.row:not(.placeholder)').first()).toBeVisible()
  await shot(page, 'step2-mail')
  await page.getByRole('button', { name: /^Account / }).click()
  await page.getByRole('menuitem', { name: 'Appearance' }).hover()
  await shot(page, 'step2-account-menu')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: 'Contacts' }).click()
  await expect(page.getByLabel('Search contacts')).toBeVisible()
  await shot(page, 'step2-contacts')
  await page.setViewportSize({ width: 900, height: 800 })
  await page.getByRole('tab', { name: 'Mail' }).click({ force: true })
  await page.goto('/webmail/#/')
  await expect(page.locator('.row:not(.placeholder)').first()).toBeVisible()
  await shot(page, 'step2-narrow')
})

test('mail', async ({ page }) => {
  await login(page)
  await expect(page.locator('.row:not(.placeholder)').first()).toBeVisible()
  await shot(page, 'step3-list')
  await page.locator('.row', { hasText: 'Suite message 27' }).click()
  await page.locator('.message.expanded').getByRole('button', { name: 'Details' }).click()
  await shot(page, 'step3-reading')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Sort' }).hover()
  await shot(page, 'step3-actions-menu')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('c')
  await expect(page.getByRole('region', { name: 'Compose' })).toBeVisible()
  await page.getByRole('button', { name: 'Send later' }).click()
  await shot(page, 'step3-compose')
  await page.keyboard.press('Escape')
})
