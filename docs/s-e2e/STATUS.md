# s-e2e STATUS

Branch `s-e2e`. Owns conformance/e2e/**, docs/guide/**, docs/s-e2e/**. Decisions: [DECISIONS.md](DECISIONS.md). Bugs:
[bugs.md](bugs.md). Cut short by the overnight budget stop.

## Done

- `conformance/e2e/suite.test.ts`: quickstart into a temp dir (removed after), boot, real clients, port 0. Passing:
  submission refuses MAIL without AUTH; STARTTLS + AUTH PLAIN submission → local delivery; IMAPS IDLE sees EXISTS;
  IMAP SEARCH BODY; JMAP session + Email/query; autoconfig XML; `/api/v1/queue`. Failing, filed: E1 (no mailauth
  plugins in quickstart), E2 (no POP3 in quickstart).
- `docs/guide/README.md`: install (quickstart, Docker/Compose), ports, DNS, domains/users, clients, webmail, filters,
  admin, backups, upgrading from v3, decisions.

## Gaps (not built)

SCRAM, inbound SPF/DKIM/DMARC results, DKIM-signed outbound to a sink, bounce/DSN, CONDSTORE/QRESYNC, POP3, JMAP
EmailSubmission/push, ManageSieve, Playwright webmail and /admin flows, auto-ban, SIGTERM drain. Pieces to reuse:
`conformance/outbound/sink.ts` (outbound.ini `[relay] host/port` points outbound at it), `fake-dns.ts`, ban.ini
`allowlist` (loopback is allowlisted by default), packages/webmail/e2e/suite (Playwright against the real server).

## Numbers

5 pass, 2 fail (E1, E2), about 1 s after boot. Full `npm run ci` not run (budget stop); lint, format and typecheck
of the new file pass.

## Re-run

```sh
node --test --test-force-exit conformance/e2e/suite.test.ts
```
