import net from 'node:net'
import { expect, type Page, test } from '@playwright/test'

const ALICE = { username: 'alice@suite.test', password: 'alice-dev-password' }

test.describe.configure({ mode: 'serial' })

async function login(page: Page): Promise<void> {
  await page.goto('/webmail/')
  await page.getByLabel('Email address').fill(ALICE.username)
  await page.getByLabel('Password').fill(ALICE.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.app[data-status=ready]')).toBeAttached()
}

/** One message to alice over SMTP, as a remote sender would send it. */
async function smtp(subject: string): Promise<void> {
  const socket = net.connect(Number(process.env.FILTERS_SMTP_PORT), '127.0.0.1')
  socket.setEncoding('utf8')
  let buf = ''
  const reply = () =>
    new Promise<string>((resolve) => {
      const check = () => {
        const m = /^(?:\d{3}-[^\n]*\n)*\d{3} [^\n]*\n/.exec(buf)
        if (!m) return
        buf = buf.slice(m[0].length)
        socket.off('data', on)
        resolve(m[0])
      }
      const on = (d: string) => {
        buf += d
        check()
      }
      socket.on('data', on)
      check()
    })
  const send = async (line: string) => {
    socket.write(`${line}\r\n`)
    return reply()
  }
  await reply()
  await send('EHLO sender.example')
  await send('MAIL FROM:<carol@example.org>')
  expect(await send('RCPT TO:<alice@suite.test>')).toMatch(/^250 /)
  await send('DATA')
  expect(
    await send(
      `From: Carol <carol@example.org>\r\nTo: alice@suite.test\r\nSubject: ${subject}\r\n\r\nPlease pay.\r\n.`,
    ),
  ).toMatch(/^250 /)
  await send('QUIT')
  socket.destroy()
}

test('a rule made in the filter editor files the next message', async ({ page }) => {
  await login(page)
  await page.goto('/webmail/#/settings/filters')
  const rules = page.getByRole('form', { name: 'Filter rules' })
  await expect(rules.getByText('No rules yet.')).toBeVisible()
  await rules.getByRole('button', { name: 'Add rule' }).click()
  const rule = rules.getByRole('group', { name: 'Rule 1' })
  await rule.getByLabel('Rule name').fill('Invoices')
  await rule.getByLabel('Condition').selectOption('subject')
  await rule.getByLabel('Value').fill('invoice')
  await rule.getByLabel('Folder').selectOption('Archive')
  await rule.getByRole('button', { name: 'Add action' }).click()
  await rule.getByLabel('Action').nth(1).selectOption('read')
  await rules.getByRole('button', { name: 'Save filters' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Saving: done' })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Filter scripts' })).toContainText('webmail-filters')
  await expect(page.getByRole('table', { name: 'Filter scripts' })).toContainText('Active')

  await smtp('Invoice 42 for November')
  await page.goto('/webmail/#/')
  await page.locator('[data-role=archive] .folder-link').click()
  await expect(page.locator('.row:not(.placeholder)').filter({ hasText: 'Invoice 42 for November' })).toHaveCount(1, {
    timeout: 20_000,
  })
})

test('the saved rules open again in the editor; edits to the Sieve open the raw editor', async ({ page }) => {
  await login(page)
  await page.goto('/webmail/#/settings/filters')
  const rule = page.getByRole('group', { name: 'Rule 1' })
  await expect(rule.getByLabel('Rule name')).toHaveValue('Invoices')
  await expect(rule.getByLabel('Value')).toHaveValue('invoice')
  await page.getByRole('button', { name: 'Edit as Sieve' }).click()
  const raw = page.getByRole('form', { name: 'Sieve script' })
  await expect(raw.getByLabel('Sieve source')).toHaveValue(/fileinto :create :flags "\\\\Seen" "Archive";/)
  await raw
    .getByLabel('Sieve source')
    .fill('require "fileinto";\nif header :contains "subject" "invoice" { fileinto "Archive"\n')
  await raw.getByRole('button', { name: 'Check' }).click()
  await expect(raw).toContainText('line')
  await raw
    .getByLabel('Sieve source')
    .fill('require "fileinto";\nif header :contains "subject" "receipt" { fileinto "Archive"; }\n')
  await raw.getByRole('button', { name: 'Save and turn on' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Saving: done' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('form', { name: 'Sieve script' })).toBeVisible()
  await expect(page.getByLabel('Sieve source')).toHaveValue(/"receipt"/)
  await page.getByRole('button', { name: 'Vacation response' }).click()
  await expect(page).toHaveURL(/#\/settings\/vacation$/)
})
