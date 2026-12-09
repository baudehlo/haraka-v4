import { expect, test } from '@playwright/test'

const POST = '/lists/team@example.com/archive/msg/h1@example.com'

test('with scripts, an HTML post shows sanitised in a sandboxed frame: no script, no remote image', async ({
  page,
}) => {
  const remote: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('tracker.example')) remote.push(r.url())
  })
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(POST)
  const frame = page.locator('div.post iframe.html')
  await expect(frame).toBeVisible()
  expect(await frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox')
  const body = page.frameLocator('div.post iframe.html')
  await expect(body.locator('b')).toHaveText('Rich')
  await expect(body.locator('a')).toHaveText('ev…@example.com')
  await expect(body.locator('a')).toHaveAttribute('href', 'mailto:ev…@example.com')
  expect(await body.locator('script').count()).toBe(0)
  await expect(body.locator('img')).not.toHaveAttribute('src', /.+/)
  await expect(page.locator('div.post .text')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined()
  expect(remote).toEqual([])
  expect(errors).toEqual([])
})

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false })

  test('an HTML post shows its text version', async ({ page }) => {
    await page.goto(POST)
    await expect(page.locator('div.post .text')).toHaveText('Plain version, write to ev…@example.com')
    await expect(page.locator('iframe')).toHaveCount(0)
  })
})
