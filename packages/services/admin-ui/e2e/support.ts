import { expect, type Page } from '@playwright/test'
import { ApiClient } from '../src/api.ts'
import { AuthClient } from '../src/auth.ts'
import { DirectoryApi, type Principal } from '../src/directory.ts'
import { cookieFetch } from '../test/support/http.ts'
import { OPERATOR } from '../test/support/server.ts'

export { OPERATOR }
export { TENANT, TENANT_ADMIN, USER } from '../test/support/seed.ts'

export const url = () => process.env.ADMIN_E2E_URL as string

export const unique = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

/** Collects page errors and console errors (CSP violations among them); a test asserts there were none. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    // Failed API calls the test provokes on purpose log as resource errors with their status.
    if (m.type() === 'error' && !/status of (400|401|403|404|409|503)/.test(m.text())) errors.push(m.text())
  })
  return errors
}

export async function signIn(page: Page, username: string, password: string): Promise<void> {
  await page.goto('/admin/')
  await page.getByLabel('Username or email').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
}

export const nav = (page: Page) => page.getByRole('navigation', { name: 'Sections' })

/** The operator's directory client, outside the browser, for test set-up. */
export async function operatorApi(): Promise<{ directory: DirectoryApi; auth: AuthClient }> {
  const f = cookieFetch(url())
  const auth = new AuthClient(`${url()}/auth`, f)
  await auth.login(OPERATOR)
  return { directory: new DirectoryApi(new ApiClient({ base: `${url()}/api/v1`, csrf: auth.csrf, fetch: f })), auth }
}

/** A fresh account in the seed tenant's domain. */
export async function newUser(prefix: string, password = 'user-password-1'): Promise<Principal & { password: string }> {
  const { directory } = await operatorApi()
  const name = `${unique(prefix)}@admin.test`
  return { ...(await directory.createPrincipal({ name, emails: [name], password })), password }
}

/** Publishes records in the server's test DNS zone. */
export async function publish(records: readonly { name: string; type: string; value: string }[]): Promise<void> {
  const res = await fetch(`${url()}/__test/dns`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ records }),
  })
  expect(res.ok).toBe(true)
}
