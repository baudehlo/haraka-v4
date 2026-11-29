import { expect, type APIRequestContext, type Page } from '@playwright/test'

export async function reset(request: APIRequestContext, count = 60): Promise<void> {
  const r = await request.post('/__test/reset', { data: { count } })
  expect(r.ok()).toBe(true)
}

export interface ServerState {
  outbox: { from: string; rcpt: string[]; subject: string }[]
  vacation: Record<string, unknown>
  identities: Record<string, unknown>[]
  emails: {
    id: string
    subject: string
    mailboxes: string[]
    keywords: Record<string, true>
    attachments: string[]
    text: string | null
    html: string | null
  }[]
}

export async function serverState(request: APIRequestContext): Promise<ServerState> {
  return (await (await request.get('/__test/state')).json()) as ServerState
}

/** Collects console errors and page errors; a test can assert there were none. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    // The session probe before sign-in is an expected 401.
    if (m.type() === 'error' && !/401/.test(m.text())) errors.push(m.text())
  })
  return errors
}

export async function login(page: Page, username = 'alice@example.com', password = 'alice-password'): Promise<void> {
  await page.goto('/webmail/')
  await page.getByLabel('Email address').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.app[data-status=ready]')).toBeAttached()
  await expect(page.locator('.row:not(.placeholder)').first()).toBeVisible()
}

export const rows = (page: Page) => page.locator('.row:not(.placeholder)')
