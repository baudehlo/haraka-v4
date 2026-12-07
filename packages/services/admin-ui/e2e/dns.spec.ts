import { expect, type Page, test } from '@playwright/test'
import { ApiClient } from '../src/api.ts'
import { AuthClient } from '../src/auth.ts'
import { DirectoryApi } from '../src/directory.ts'
import { OnboardApi } from '../src/onboard.ts'
import { cookieFetch } from '../test/support/http.ts'
import { ROUTE53_KEY } from '../test/support/server.ts'
import { OPERATOR, publish, signIn, TENANT, TENANT_ADMIN, unique, url, watchErrors } from './support.ts'

const OTHER = { id: 'globex', name: 'Globex', domain: 'globex.test' }
const OTHER_ADMIN = { username: 'boss@globex.test', password: 'globex-password' }

async function operator() {
  const f = cookieFetch(url())
  const auth = new AuthClient(`${url()}/auth`, f)
  await auth.login(OPERATOR)
  const api = new ApiClient({ base: `${url()}/api/v1`, csrf: auth.csrf, fetch: f })
  return { directory: new DirectoryApi(api), onboard: new OnboardApi(api) }
}

const banner = (page: Page) => page.getByRole('complementary', { name: 'DNS status' })

test.beforeAll(async () => {
  const { directory, onboard } = await operator()
  if (!(await directory.tenants()).some((t) => t.id === OTHER.id)) {
    await directory.putTenant({ id: OTHER.id, name: OTHER.name })
    await directory.putDomain({ name: OTHER.domain, tenant: OTHER.id, kind: 'local' })
    await directory.createPrincipal({
      name: OTHER_ADMIN.username,
      emails: [OTHER_ADMIN.username],
      tenant: OTHER.id,
      roles: ['tenant-admin'],
      password: OTHER_ADMIN.password,
    })
  }
  // nothing is published for either tenant's domain: both latest reports fail
  for (const d of [TENANT.domain, OTHER.domain]) await onboard.doctor(d)
})

test('a tenant admin sees red DNS warnings for its own domains only, each linking to the check', async ({ page }) => {
  const errors = watchErrors(page)
  await signIn(page, TENANT_ADMIN.username, TENANT_ADMIN.password)
  await expect(banner(page)).toHaveClass(/dns-banner-error/)
  await expect(banner(page)).toContainText(TENANT.domain)
  await expect(banner(page)).not.toContainText(OTHER.domain)
  await expect(banner(page)).not.toContainText('tenant acme')
  await expect(page.getByRole('img', { name: /domains? with DNS problems/ })).toBeVisible()
  await banner(page).locator(`li[data-domain="${TENANT.domain}"][data-check="mx"]`).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`#/domains/${TENANT.domain}/dns/mx$`))
  const row = page.getByRole('table', { name: 'DNS check' }).locator('tr[data-check="mx"]')
  await expect(row).toHaveClass(/highlight/)
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(row).toBeInViewport()
  await expect(row).toContainText('No MX record: mail for acme.test cannot reach this server.')
  await expect(row.getByRole('button', { name: 'Copy MX fix' })).toBeVisible()
  // the other tenant's domain is not there for this admin, through the UI or the API
  const other = await page.evaluate(async (d) => {
    const statuses = await Promise.all(
      [`/api/v1/onboard/domains/${d}/report`, `/api/v1/onboard/domains/${d}/publish`].map(
        async (p) => (await fetch(p)).status,
      ),
    )
    const listed = ((await (await fetch('/api/v1/onboard/dns-status')).json()) as { domains: { domain: string }[] })
      .domains
    return { statuses, listed: listed.map((x) => x.domain) }
  }, OTHER.domain)
  expect(other).toEqual({ statuses: [404, 404], listed: [TENANT.domain] })
  expect(errors).toEqual([])
})

test('the other tenant admin sees only its domain; the operator sees both, the tenant named', async ({ page }) => {
  await signIn(page, OTHER_ADMIN.username, OTHER_ADMIN.password)
  await expect(banner(page)).toContainText(OTHER.domain)
  await expect(banner(page)).not.toContainText(TENANT.domain)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await signIn(page, OPERATOR.username, OPERATOR.password)
  for (const t of [TENANT, OTHER]) {
    const item = banner(page).locator(`li[data-domain="${t.domain}"]`).first()
    await expect(item).toContainText(`tenant ${t.id}`)
    await expect(item).toHaveAttribute('data-severity', 'error')
  }
  await expect(page.locator('[data-kpi=dns]')).toContainText('to fix')
  await page.getByRole('link', { name: 'Domains', exact: false }).first().click()
  const row = page.getByRole('row').filter({ hasText: OTHER.domain })
  await row.getByRole('link', { name: /to fix/ }).click()
  await expect(page).toHaveURL(new RegExp(`#/domains/${OTHER.domain}/dns$`))
  await expect(page.getByRole('table', { name: 'DNS check' })).toBeVisible()
})

test('publish to Route 53: credentials, preview with a conflict, replace it, apply, and the check passes', async ({
  page,
}) => {
  const errors = watchErrors(page)
  const domain = `${unique('pub')}.test`
  const { directory, onboard } = await operator()
  await directory.putDomain({ name: domain, tenant: null, kind: 'local' })
  await onboard.generateDkim(domain, 'ed25519-sha256')
  await publish([
    { name: domain, type: 'SOA', value: 'ns-7.awsdns-07.com hostmaster.example 1 300' },
    { name: domain, type: 'NS', value: 'ns-7.awsdns-07.com' },
  ])
  const zone = {
    id: `Z${Date.now().toString(36).toUpperCase()}`,
    name: domain,
    sets: [{ name: `${domain}.`, type: 'MX', ttl: 300, values: ['5 mx.elsewhere.test.'] }],
  }
  expect((await fetch(`${url()}/__test/route53`, { method: 'POST', body: JSON.stringify(zone) })).ok).toBe(true)

  await signIn(page, OPERATOR.username, OPERATOR.password)
  await page.goto(`/admin/#/domains/${domain}`)
  const card = page.getByRole('region', { name: 'Publish DNS records' })
  await expect(card).toContainText(`Your DNS is hosted at Amazon Route 53 (zone ${domain})`)
  await card.getByText('IAM policy for these credentials').click()
  await expect(card.locator('pre')).toContainText('route53:ChangeResourceRecordSets')
  await card.getByLabel('Access key ID').fill(ROUTE53_KEY.accessKeyId)
  await card.getByLabel('Secret access key').fill('wrongSecret/butWellFormed+01')
  await card.getByLabel('Access key ID').fill('AKIAWRONGWRONGWRONG1')
  await card.getByRole('button', { name: 'Save credentials' }).click()
  await expect(card.getByRole('alert')).toContainText('Route 53 refused the credentials')
  await card.getByLabel('Access key ID').fill(ROUTE53_KEY.accessKeyId)
  await card.getByLabel('Secret access key').fill(ROUTE53_KEY.secretAccessKey)
  await card.getByRole('button', { name: 'Save credentials' }).click()
  await expect(card).toContainText('Publishing with the Route 53 access key AKIA…ITE1')
  await expect(card).not.toContainText(ROUTE53_KEY.secretAccessKey)

  await card.getByRole('button', { name: 'Preview changes' }).click()
  const changes = card.getByRole('table', { name: 'DNS changes' })
  await expect(changes.locator('tr[data-change="mx"]')).toHaveAttribute('data-kind', 'conflict')
  await expect(changes.locator('tr[data-change="mx"]')).toContainText('mx.elsewhere.test')
  await expect(changes.locator('tr[data-change="spf"]')).toHaveAttribute('data-kind', 'create')
  const apply = card.getByRole('button', { name: /^Apply \d+ changes?$/ })
  const before = Number((await apply.textContent())?.match(/\d+/)?.[0])
  await changes.getByLabel('Replace MX').check()
  await expect(apply).toHaveText(`Apply ${before + 1} changes`)
  await apply.click()
  await expect(page.getByRole('status').filter({ hasText: 'at Amazon Route 53' })).toBeVisible()
  const check = page.getByRole('table', { name: 'DNS check' })
  await expect(check.locator('[data-check=mx]')).toHaveAttribute('data-status', 'ok')
  await expect(check.locator('[data-check=spf]')).toHaveAttribute('data-status', 'ok')
  await expect(check.locator('[data-check=dmarc]')).toHaveAttribute('data-status', 'ok')
  await card.getByRole('button', { name: 'Preview changes' }).click()
  await expect(changes.locator('tr[data-change="mx"]')).toHaveAttribute('data-kind', 'unchanged')
  expect(errors).toEqual([])
})

test('a host without an API: its instructions link and the zone file to download', async ({ page }) => {
  const domain = `${unique('gd')}.test`
  const { directory } = await operator()
  await directory.putDomain({ name: domain, tenant: null, kind: 'local' })
  await publish([
    { name: domain, type: 'SOA', value: 'ns01.domaincontrol.com hostmaster.example 1 300' },
    { name: domain, type: 'NS', value: 'ns01.domaincontrol.com' },
  ])
  await signIn(page, OPERATOR.username, OPERATOR.password)
  await page.goto(`/admin/#/domains/${domain}/publish`)
  const card = page.getByRole('region', { name: 'Publish DNS records' })
  await expect(card).toContainText('Your DNS is hosted at GoDaddy')
  await expect(card.getByRole('link', { name: 'GoDaddy' })).toHaveAttribute('href', /godaddy\.com/)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download zone file' }).click()
  expect((await download).suggestedFilename()).toBe(`${domain}.zone`)
})
