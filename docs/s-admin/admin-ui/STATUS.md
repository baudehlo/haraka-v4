# admin-ui: STATUS

Branch `s-admin-ui`. `@haraka/admin-ui`: the operator, tenant-admin and self-service SPA at `/admin` on the shared
HTTP listener. Decisions: [DECISIONS.md](DECISIONS.md); requests to other owners: [requests.md](requests.md).

Sources read: RFC 9457 (problem details), RFC 6238/4226 (TOTP), RFC 1035 §5.1 (zone files), RFC 7208 §3.3 (TXT
strings), W3C WebAuthn Level 2, the Prometheus text exposition format 0.0.4, ISO/IEC 18004 (quiet zone; the encoder
is `uqr`, MIT), the WAI-ARIA authoring practices. In this repo: packages/services/webmail (D2-D7, D14-D16, service, static,
build, auth, e2e), packages/services/auth (web sessions, admin API, WebAuthn), packages/services/onboard, packages/kernel/haraka (admin
routes, metrics, service contract). No GPL/AGPL/LGPL/EUPL source was opened.

## Done

| Part | Where | Tests |
| --- | --- | --- |
| Service: `/admin` mount (`auth: 'none'`), built-at-start `ui-dist`, ETags, brotli/gzip, strict CSP, XFO DENY, nosniff, no-referrer, COOP/CORP; `admin.ini` schema | `src/service.ts`, `src/static.ts`, `src/build.ts`, `src/config.ts` | `test/service.test.ts`, `e2e/security.spec.ts` |
| Sign-in (cookie + in-memory CSRF token), TOTP step, passkey sign-in, sign-out, session expiry → sign-in | `src/auth.ts`, `src/session.ts`, `src/webauthn.ts`, `ui/login.tsx` | `test/clients.test.ts`, `e2e/auth.spec.ts`, `e2e/passkey.spec.ts` |
| Role-based navigation (operator / tenant admin / user) | `src/nav.ts`, `ui/app.tsx` | `test/units.test.ts`, `e2e/nav.spec.ts` |
| Dashboard: readyz checks, traffic from Prometheus text, queue stats, all metrics | `src/metrics.ts`, `ui/dashboard.tsx` | units, clients, e2e queue |
| Domains: list/create/delete; onboarding wizard (domain → DKIM → records with copy buttons and zone file → live DNS check with re-check → done); domain page with records, DNS check, DKIM rotation (generate pending, activate when published or anyway, delete retired) | `src/wizard.ts`, `src/onboard.ts`, `ui/domains.tsx`, `ui/dns.tsx` | clients, `e2e/domains.spec.ts` |
| Certificates and ACME orders (the onboard API; ACME off by default says so) | `ui/certificates.tsx` | clients, e2e domains |
| Accounts (individual/shared/resource): create with password and quota, profile, addresses, tenant, roles, disable/enable, set password, app passwords, delete | `src/directory.ts`, `src/validate.ts`, `ui/accounts.tsx` | clients, `e2e/accounts.spec.ts` |
| Groups and lists with members; aliases; tenants | `ui/groups.tsx`, `ui/aliases.tsx`, `ui/tenants.tsx` | clients, e2e accounts |
| Self-service: password change, app passwords (shown once), TOTP enrol with a local QR code and disable, passkeys add/remove | `ui/me.tsx`, `src/qr.ts`, `ui/passkey.ts` | clients, `e2e/me.spec.ts`, e2e passkey |
| Queue: filters, pages, retry matching, detail, retry destination, delete, explain (decisions and changes); 401 from the core shown as operator-required | `src/server-api.ts`, `src/queue.ts`, `ui/queue.tsx` | clients (real deferred items via SMTP + outbound), `e2e/queue.spec.ts` |
| Bans: list, ban address/CIDR for a duration, unban, unlock an account | `ui/bans.tsx` | clients, `e2e/bans.spec.ts` (locks a real account with 30 failures) |
| Accessibility: labelled controls (checked on every page), focus to the page heading on navigation, skip link, inline confirmations, `aria-current`, live status region; mobile layout with a menu button | `ui/*` | e2e nav, auth |
| Real-server dev and test backend: store, `@haraka/auth`, `@haraka/autoconfig`, `@haraka/onboard`, smtp, deliver, outbound, admin UI; in-memory DNS zone as `dnsServiceRef` | `test/support/server.ts`, `zone.ts`, `test-hooks.ts`, `seed.ts`, `dev-server.ts` | all |

## Numbers

- Node: 46 tests in `packages/services/admin-ui/test` (units, clients against the real server, service, ui-typecheck).
  Coverage of `packages/services/admin-ui/src`: 99.9% lines, 98.7% branches, 98.7% functions.
- Playwright: 23 tests, all passing (about 35 s), Chromium 1.62.0.
- Bundle: ~97 KB minified JS (Preact + uqr + app), ~7 KB CSS, before compression.

## Gaps

- (Done in packages/kernel/haraka: the core routes take an operator session.) Formerly: the core's queue/explain routes refused the session (requests.md R1): the queue screens work from loopback on an
  install without an http.ini admin token, and say why otherwise.
- "Messages out" is not on the dashboard: outbound exports no metrics yet (R5).
- Banning an allow-listed or malformed target answers 500 from s-auth (R6); the UI shows "The server answered 500"
  for it, after its own validation catches malformed input.
- Account locks cannot be listed (R6); unlock is by username.
- No audit view; s-auth logs admin changes only (s-auth D34).
- examples/suite does not list the admin UI yet (R2, owned by s-server).

## Re-run

```sh
node --test --test-concurrency=2 --experimental-test-coverage --test-coverage-include='packages/services/admin-ui/src/**' \
  'packages/services/admin-ui/test/*.test.ts'
npm run e2e -w @haraka/admin-ui     # builds ui-dist, starts the real server on port 0, runs Playwright
npm run dev -w @haraka/admin-ui     # http://127.0.0.1:31500/admin/, credentials printed at start
```
