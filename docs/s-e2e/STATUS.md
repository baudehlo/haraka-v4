# s-e2e STATUS

Branch `s-e2e`. Owns conformance/e2e/**, docs/guide/**, docs/s-e2e/**. Decisions: [DECISIONS.md](DECISIONS.md). Bugs:
[bugs.md](bugs.md).

## Done

`conformance/e2e/suite.test.ts` writes a quickstart install into a temp dir, makes the operator edits it needs, and
boots the server in-process with a static DNS zone. A scripted SMTP sink stands in for the internet. Every check uses
a real protocol client on port 0, and the temp dir is removed afterwards. The checks:

- Submission: MAIL without AUTH is refused; STARTTLS + AUTH PLAIN → local delivery.
- IMAP: IDLE sees EXISTS, SEARCH BODY, CONDSTORE/QRESYNC resync (VANISHED (EARLIER), CHANGEDSINCE).
- JMAP: Email/query; a user added over the admin API receives EmailSubmission/set mail; their EventSource gets a StateChange.
- Inbound MX: SPF, DKIM and DMARC all pass in Authentication-Results under `config/me`.
- POP3S: USER/PASS, STAT, RETR.
- Outbound: DKIM-signed for the domain, verified with mailauth at the sink. A sink 550 comes back as an RFC 3464 DSN in INBOX.
- ManageSieve: STARTTLS, AUTHENTICATE, PUTSCRIPT, SETACTIVE. fileinto :create files the mail; vacation replies once per sender.
- Autoconfig XML; `/api/v1/queue`.
- Auto-ban: failed IMAP logins → BYE at connect and 4xx on SMTP. The ban is listed and lifted over `/api/v1/bans`.
- Graceful drain: SIGTERM to the real CLI (`haraka -c`) with a session in DATA. Fails on bug E4.

Operator edits the suite makes after quickstart (DECISIONS E4): `outbound.ini [relay]` → the sink, `ban.ini
allowlist=192.0.2.0/24` (loopback is allowlisted by default) and `ip_threshold=3`.

`docs/guide/README.md`: the user guide.

## Numbers

14 checks: 13 pass, 1 fails (E4). About 7 s after boot.

## Gaps

- The Playwright webmail and /admin flows run in their packages (`npm run e2e:webmail`, `npm run e2e:admin`, webmail
  `e2e:suite`) against the real server. This suite does not drive a browser.
- SCRAM over SMTP is covered by packages/services/auth/test/server.test.ts, not here.

## Re-run

```sh
node --test --test-force-exit conformance/e2e/suite.test.ts
```
