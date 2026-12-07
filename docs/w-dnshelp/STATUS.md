# w-dnshelp STATUS

Branch `w-dnshelp`: self-service DNS for a domain. Decisions A32–A38 in [docs/s-admin/DECISIONS.md](../s-admin/DECISIONS.md);
the user guide's [Setting up DNS](../guide/README.md#setting-up-dns).

## Done

- DNS host detection: zone apex from the SOA walk (below the public suffix), host from the SOA primary and NS set
  (17 hosts), shown before anything is asked (`GET …/domains/:d/dns-host`, wizard and domain page).
- Publishing to Route 53 (AWS SDK v3: access key or the server's role; zone-scoped IAM policy shown) and Cloudflare
  (zone-scoped token): credentials per tenant and host, checked, sealed under `auth.ini [main] secret_key`, shown as
  a summary only. Preview (create / update / unchanged / conflict / by hand), accept conflicts (SPF merge, MX
  elsewhere, CNAME, Cloudflare proxy), apply, check. Never removes what it did not write unasked. Other hosts: the
  host's instructions link and a downloadable zone file.
- Scheduled checks of every hosted domain (1 h ± 10 %, one TTL after a publish), latest reports kept across restarts,
  `haraka_dns_checks{status}`, `GET /api/v1/onboard/dns-status` and `…/domains/:d/report`, scoped per tenant on the
  server.
- Admin UI: red/amber banner on every page, Domains nav badge, DNS column, dashboard tile; each warning links to the
  domain's check with the row highlighted, or to the publish card.
- Plain-language messages with the value to set (`fix`); traps: several SPF records, SPF over 10 lookups, DMARC
  quarantine/reject before DKIM verifies, CNAME at the domain, MX elsewhere, PTR (AWS Elastic IP command), outbound
  port 25 (probe, warning).

## Tests

- Onboard: host table, Route 53 (real SDK) and Cloudflare clients against local fakes, plan/apply/conflicts, store,
  tenant scoping of credentials and status (two tenants, cross-tenant 404), monitor with an injected clock, traps.
- Admin UI: clients against the real server with a fake Route 53 whose writes reach the test zone; Playwright
  `e2e/dns.spec.ts` (banner per tenant, operator view with tenants, link targets and highlight, publish flow, zone
  file download); the whole e2e suite passes (34).

## Not done / for Matt

- No real DNS was touched. Real-world check on baudehlo.com (Route 53): enter an access key limited by the shown IAM
  policy (or attach it to the instance role), Preview, Apply.
- `config/dns/reports.json` was committed by a test run in two commits and is deleted again on this branch; the tests
  now keep that state in their temp dirs.
