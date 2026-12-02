# s-admin STATUS

Branch `s-admin`. Owns packages/services/onboard, packages/services/autoconfig, packages/services/admin-ui, packages/kernel/bundle, conformance/admin.
Decisions: [DECISIONS.md](DECISIONS.md). Requests to other owners: [requests.md](requests.md) and [admin-ui/requests.md](admin-ui/requests.md). The onboard API:
[api.md](api.md). Sub-agents: [admin-ui/STATUS.md](admin-ui/STATUS.md), [acme/STATUS.md](acme/STATUS.md).

Sources read: RFC 1035, 3596, 5321, 6186, 6376, 7208, 7489 and RFC 9989 (DMARCbis), 7671, 7672, 8314, 8461, 8460,
8463, 8555, 8620 §2.2, 7638; Mozilla's autoconfig wiki page (config-v1.1.xml format), Microsoft's [MS-OXDSCLI]
(POX Autodiscover), Apple's Configuration Profile Reference (com.apple.mail.managed). No GPL/AGPL/LGPL source opened.

## Done

| Part | Where | Tests |
| --- | --- | --- |
| Mozilla autoconfig (`/mail/config-v1.1.xml`, `/.well-known/autoconfig/…`), Autodiscover POX + JSON, unsigned `.mobileconfig`, MTA-STS policy file; all `auth: none`, directory domains only | packages/services/autoconfig | `test/service.test.ts` over the real server and HTTP, `test/formats.test.ts` |
| DNS records: MX, A/AAAA, SPF, DKIM, DMARC, MTA-STS TXT + host, TLS-RPT, RFC 6186/8314 SRV, JMAP SRV, autoconfig/autodiscover, DANE TLSA; zone-file output | packages/services/onboard/src/records.ts | `test/records.test.ts` |
| Doctor: resolves every record through the core DNS seam, PTR + FCrDNS, the HTTPS MTA-STS policy; says what to publish or change | src/doctor.ts | `test/doctor.test.ts` |
| DKIM keys in s-outbound's signer layout with pending/retired rotation, verified by signing with s-outbound's `fileKeyStore` and verifying with mailauth | src/dkim.ts | `test/dkim.test.ts` |
| `/api/v1/onboard` behind s-auth sessions (CSRF, roles, tenant scoping) | src/routes.ts, src/service.ts | `test/service.test.ts` (real server, s-auth), `test/service-acme.test.ts` |
| ACME HTTP-01 client (sub-agent) + standalone port-80 challenge listener; `selfSignedCertificate` | src/acme/, src/responder-listener.ts | see acme/STATUS.md |
| `haraka quickstart <domain>`: install dir (SQLite + blob-pack, or `--blob fs`), first operator + postmaster alias, DKIM key, self-signed cert, records, doctor | packages/kernel/bundle | `test/quickstart.test.ts` boots the real server from the written dir and uses SMTP submission (implicit TLS, AUTH) → local delivery → IMAPS SEARCH, HTTPS webmail, JMAP session, autoconfig, onboard API |
| Admin UI at `/admin` (sub-agent): dashboard, domains + onboarding wizard with live DNS checks, DKIM rotation, certificates/ACME, accounts/groups/aliases/tenants/quotas, queue, bans, self-service password/app passwords/TOTP/passkeys | packages/services/admin-ui | see [admin-ui/STATUS.md](admin-ui/STATUS.md) (46 node tests, 23 Playwright flows); the quickstart test fetches `/admin/` from the written install |
| Dockerfile (node:26-slim, non-root, read-only root fs), entrypoint, Compose example (+ Rspamd/Valkey profile) | packages/kernel/bundle/docker | `conformance/admin/docker/smoke.ts` (below) |

## Server pieces (built here at the orchestrator's request)

- Operator routes accept s-auth operator sessions; TLS listeners use cert stores (ACME) before tls.ini with live swap; `dkim_sign` keys relative to the config dir; `systemResolver` exported; `haraka quickstart`; examples/suite serves `/admin`, the onboard API and autoconfig. Tests: packages/kernel/haraka/test/certs-operator.test.ts, packages/services/admin-ui/test/suite.test.ts.

## Docker smoke test (2026-11-29)

`docker build -f packages/kernel/bundle/docker/Dockerfile -t s-admin-haraka:4 .` then
`node conformance/admin/docker/smoke.ts s-admin-haraka:4` (container `s-admin-smoke-…` on 127.0.0.1 with a read-only
root, all capabilities dropped and a named volume; the container and volume are removed afterwards):

```
ok   quickstart on first start, server listening: Haraka is set up; listening
ok   SMTP submission 465: AUTH PLAIN, message to postmaster: accepted
ok   IMAPS 993: LOGIN, the message is in INBOX: found
ok   HTTPS 443: /admin/ and /webmail/: 200 200
ok   runs as node with a read-only root: node; touch: cannot touch '/app/x': Read-only file system
```

## Gaps

- DNS provider APIs (publishing records automatically, 07 §7.3) are not built; the doctor checks what the operator published.

## Re-run

```sh
npm ci
node --test --test-concurrency=2 packages/services/autoconfig/test/*.test.ts packages/services/onboard/test/*.test.ts packages/kernel/bundle/test/*.test.ts
node packages/kernel/bundle/src/cli.ts quickstart example.com --dir /tmp/hq --port-offset 30000   # then: node packages/kernel/haraka/src/cli.ts -c /tmp/hq
docker build -f packages/kernel/bundle/docker/Dockerfile -t haraka:4 . && node conformance/admin/docker/smoke.ts haraka:4
```
