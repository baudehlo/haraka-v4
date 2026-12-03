import { expect, test } from '@playwright/test'
import { totpNow } from '../test/support/totp.ts'
import { newUser, signIn, watchErrors, withFrozenClock } from './support.ts'

test('self-service: app password, TOTP enrol and disable, password change', async ({ page }) => {
  const errors = watchErrors(page)
  const user = await newUser('self')
  await signIn(page, user.name, user.password)
  await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeVisible()

  // app password: the secret is shown once
  const apps = page.getByRole('region', { name: 'App passwords' })
  await apps.getByLabel('Label').fill('Thunderbird')
  await apps.getByRole('button', { name: 'Create app password' }).click()
  const secret = (await apps.locator('[data-secret]').textContent()) ?? ''
  expect(secret.length).toBeGreaterThan(10)
  await apps.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(apps.getByRole('row').filter({ hasText: 'Thunderbird' })).toBeVisible()
  await expect(page.getByText(secret)).toHaveCount(0)
  const row = apps.getByRole('row').filter({ hasText: 'Thunderbird' })
  await row.getByRole('button', { name: 'Revoke' }).click()
  await row.getByRole('button', { name: 'Confirm' }).click()
  await expect(apps.getByText('No app passwords.')).toBeVisible()

  // TOTP: the QR code is drawn locally; the key is shown for typing
  const two = page.getByRole('region', { name: 'Two-step sign-in' })
  await two.getByRole('button', { name: 'Set up two-step sign-in' }).click()
  await expect(two.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible()
  const key = ((await two.locator('[data-totp-secret]').textContent()) ?? '').trim()
  expect(key).toMatch(/^[A-Z2-7]{32}$/)
  await two.getByLabel('Code from the app').fill('000000')
  await two.getByRole('button', { name: 'Turn on' }).click()
  await expect(two.getByRole('alert')).toContainText('Wrong')
  await withFrozenClock(async (at) => {
    await two.getByLabel('Code from the app').fill(totpNow(key, -1, at))
    await two.getByRole('button', { name: 'Turn on' }).click()
    await expect(two.getByText('on', { exact: true })).toBeVisible()
    await two.getByLabel('Code to turn it off').fill(totpNow(key, 0, at))
    await two.getByRole('button', { name: 'Turn off' }).click()
    await expect(two.getByText('off', { exact: true })).toBeVisible()
  })

  // password change: a wrong current password is refused; the new one signs in
  const pw = page.getByRole('region', { name: 'Change password' })
  await pw.getByLabel('Current password').fill('wrong-password')
  await pw.getByLabel('New password', { exact: true }).fill('changed-password')
  await pw.getByLabel('Repeat new password').fill('changed-password')
  await pw.getByRole('button', { name: 'Change password' }).click()
  await expect(pw.getByRole('alert')).toContainText('Wrong')
  await pw.getByLabel('Current password').fill(user.password)
  await pw.getByLabel('New password', { exact: true }).fill('changed-password')
  await pw.getByLabel('Repeat new password').fill('changed-password')
  await pw.getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Password changed' })).toBeVisible()
  // the session continues under the new cookie and CSRF token
  await apps.getByLabel('Label').fill('after change')
  await apps.getByRole('button', { name: 'Create app password' }).click()
  await expect(apps.locator('[data-secret]')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await signIn(page, user.name, 'changed-password')
  expect(errors).toEqual([])
})
