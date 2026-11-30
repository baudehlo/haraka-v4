import { expect, type Page, test } from '@playwright/test'
import { ALICE } from './global-setup.ts'

test.describe.configure({ mode: 'serial' })
test.use({ timezoneId: 'Europe/London', locale: 'en-GB' })

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

async function login(page: Page, hash = ''): Promise<void> {
  await page.goto(`/webmail/${hash}`)
  await page.getByLabel('Email address').fill(ALICE.username)
  await page.getByLabel('Password').fill(ALICE.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.app[data-status=ready]')).toBeAttached()
}

const rows = (page: Page) => page.locator('.card-row')

test('contacts: create with a photo, view, search, edit and delete', async ({ page }) => {
  await login(page)
  await page.getByRole('tab', { name: 'Contacts' }).click()
  await expect(page.locator('.contacts-list[data-status=ready]')).toBeVisible()
  await page.keyboard.press('c')
  const form = page.getByRole('form', { name: 'Edit contact' })
  await expect(form.getByLabel('First name')).toBeFocused()
  await form.getByLabel('First name').fill('Zelda')
  await form.getByLabel('Last name').fill('Fitzgerald')
  await form.getByRole('button', { name: 'Add email' }).click()
  await form.getByLabel('Email 1', { exact: true }).fill('zelda@example.org')
  await form.getByLabel('Email 1 type').selectOption('work')
  await form.getByRole('button', { name: 'Add phone' }).click()
  await form.getByLabel('Phone 1', { exact: true }).fill('+44 20 7946 0000')
  await form.getByLabel('Phone 1 type').selectOption('mobile')
  await form.getByRole('button', { name: 'Add address' }).click()
  await form.getByLabel('Street 1').fill('1 High Street')
  await form.getByLabel('City 1').fill('London')
  await form.getByLabel('Country 1').fill('UK')
  await form.getByLabel('Notes').fill('Writes novels')
  await form.getByLabel('Photo').setInputFiles({ name: 'z.png', mimeType: 'image/png', buffer: PNG })
  await form.getByRole('button', { name: 'Save' }).click()
  const card = page.getByRole('article', { name: 'Zelda Fitzgerald' })
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: 'zelda@example.org' })).toBeVisible()
  await expect(card.locator('dt', { hasText: 'Work email' })).toBeVisible()
  await expect(card.getByRole('link', { name: '+44 20 7946 0000' })).toHaveAttribute('href', 'tel:+442079460000')
  await expect(card.locator('.address')).toContainText('1 High Street')
  await expect(card.locator('img.avatar')).toHaveAttribute('src', /^data:image\/png;base64,/)
  await expect(rows(page).filter({ hasText: 'Zelda Fitzgerald' })).toHaveAttribute('aria-current', 'true')

  await card.getByRole('button', { name: 'Edit' }).click()
  await form.getByLabel('Organisation').fill('Jazz Age Ltd')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('article', { name: 'Zelda Fitzgerald' })).toContainText('Jazz Age Ltd')

  await page.keyboard.press('/')
  await expect(page.getByLabel('Search contacts')).toBeFocused()
  await page.keyboard.type('jazz')
  await expect(rows(page)).toHaveCount(1)
  await page.getByLabel('Search contacts').fill('nobody-here')
  await expect(page.getByText('No contacts match.')).toBeVisible()
  await page.getByLabel('Search contacts').fill('')
  await expect(rows(page).filter({ hasText: 'Zelda' })).toHaveCount(1)
})

test('autocomplete in compose offers address-book contacts', async ({ page }) => {
  await login(page)
  await page.keyboard.press('c')
  const to = page.getByRole('combobox', { name: 'To' })
  await to.fill('zel')
  await expect(page.locator('#to-suggestions').getByRole('option', { name: /Zelda Fitzgerald/ })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('add a message sender to contacts, address books, delete', async ({ page }) => {
  await login(page)
  await page.locator('.row', { hasText: 'Suite message 23' }).click()
  await page.getByRole('button', { name: 'Add to contacts' }).click()
  await expect(page).toHaveURL(/#\/contacts\/.+/)
  await expect(page.getByRole('article', { name: 'Dave Lister' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Added Dave Lister to contacts')
  await page.goBack()
  await page.getByRole('button', { name: 'Add to contacts' }).click()
  await expect(page.getByRole('status')).toContainText('Already in your contacts')
  await expect(rows(page)).toHaveCount(2)

  page.once('dialog', (d) => d.accept('Work'))
  await page.getByRole('button', { name: 'New address book' }).click()
  await expect(page.locator('[data-book="Work"]')).toBeVisible()
  await page.locator('[data-book="Work"]').getByRole('button', { name: 'Work', exact: true }).click()
  await expect(rows(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'All contacts' }).click()
  await expect(rows(page)).toHaveCount(2)

  await rows(page).filter({ hasText: 'Dave Lister' }).click()
  page.once('dialog', (d) => d.accept())
  await page.getByRole('article', { name: 'Dave Lister' }).getByRole('button', { name: 'Delete' }).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(page).toHaveURL(/#\/contacts$/)
})

test('an invitation shows an event card; Add to calendar puts it in the calendar', async ({ page }) => {
  await login(page)
  await page.getByLabel('Search mail').fill('subject:Invitation')
  await page.locator('.row', { hasText: 'Invitation: Planning' }).click()
  const invite = page.getByRole('region', { name: 'Invitation' })
  await expect(invite.getByRole('heading', { name: 'Planning' })).toBeVisible()
  // 09:00 in New York is 14:00 in London
  await expect(invite).toContainText(/Thursday,? 17 December 2026, 14:00/)
  await expect(invite).toContainText('Room 4')
  await expect(invite).toContainText('Organiser: Dave Lister <dave@example.net>')
  await expect(invite.getByRole('button', { name: /Accept|Decline/ })).toHaveCount(0)
  await invite.getByRole('button', { name: 'Add to calendar' }).click()
  await expect(page.getByRole('status')).toContainText('Added to your calendar')
  await expect(invite.getByRole('button', { name: 'Update in calendar' })).toBeVisible()
  await invite.getByRole('button', { name: 'Show in calendar' }).click()
  await expect(page).toHaveURL(/#\/calendar\/week\/2026-12-17$/)
  await expect(page.locator('.event-box[data-event="Planning"]')).toHaveAttribute('aria-label', /14:00 to 15:00/)
})
