import { expect, test } from '@playwright/test'
import { fitsPhone } from '../phone.ts'

// alice's rules belong to webmail.filters.ts
const BOB = { username: 'bob@suite.test', password: 'bob-dev-password' }

// page.route sees no request the service worker makes
test.use({ serviceWorkers: 'block' })

test('filters: the rule editor fits a phone', async ({ page, browserName }, info) => {
  // WebKit sends no Secure cookie over plain http, and this suite runs without TLS: carry the session by hand. A
  // fetched response arrives whole, so the endless push stream is left out.
  if (browserName === 'webkit') {
    let session = ''
    await page.route('**/*', async (route) => {
      if (route.request().url().includes('/eventsource')) return route.abort()
      const headers = { ...route.request().headers(), cookie: session }
      const response = await route.fetch({ headers })
      session ||= response.headers()['set-cookie']?.split(';')[0] ?? ''
      return route.fulfill({ response })
    })
  }
  await page.goto('/webmail/')
  await page.getByLabel('Email address').fill(BOB.username)
  await page.getByLabel('Password').fill(BOB.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.app[data-status=ready]')).toBeAttached()
  await page.goto('/webmail/#/settings/filters')
  const rules = page.getByRole('form', { name: 'Filter rules' })
  await rules.getByRole('button', { name: 'Add rule' }).click()
  const rule = rules.getByRole('group', { name: 'Rule 1' })
  await rule.getByRole('button', { name: 'Add condition' }).click()
  await expect(rule.getByLabel('Condition', { exact: true })).toHaveCount(2)
  await fitsPhone(page, info, 'filters', [
    rule.getByLabel('Match', { exact: true }),
    rule.getByLabel('Condition', { exact: true }).first(),
    rule.getByLabel('Value', { exact: true }).first(),
    rule.getByLabel('Folder', { exact: true }),
    rule.getByRole('button', { name: 'Add action' }),
    rules.getByRole('button', { name: 'Add rule' }),
    rules.getByRole('button', { name: 'Save filters' }),
  ])
})
