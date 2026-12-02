# sec-auth2: status

Three owner-approved follow-ups from sec-auth. Findings: [FINDINGS.md](FINDINGS.md); decisions:
[DECISIONS.md](DECISIONS.md); requests: [requests.md](requests.md).

## Done

- C1: one `Credentials.changed` path for every credential change (13 sites, audit table in FINDINGS.md); password
  change keeps the caller's session and app passwords, ends other sessions, OAuth grants and password/token logins;
  sign out everywhere (webmail Settings, admin UI My account and account page, `POST /auth/sign-out-everywhere`,
  `POST /api/v1/directory/principals/:id/sign-out-everywhere`, CLI); IMAP (IDLE too) and JMAP EventSource/WebSocket
  close when their credentials change (in process at once, other processes within 60 s).
- P1: `http.ini [main] trusted_proxies` / `proxy_header`; `clientAddress()` is the one client address for HTTP.
- L1: LDAP decoy bind; the routed directory decoys at the login's backend.

## Gaps

- POP3, SMTP and ManageSieve sessions are not re-checked after a credential change (short-lived).
- No shared pub/sub: other nodes see a change at the next 60 s re-check.

## Re-run

```sh
node --test packages/services/auth/test/credentials-changed.test.ts packages/services/auth/test/credentials-live.test.ts \
  packages/services/auth/test/ldap-decoy.test.ts packages/services/auth/test/routed.test.ts packages/services/auth/test/cli.test.ts \
  packages/services/auth/test/oauth.test.ts packages/kernel/haraka/test/trusted-proxies.test.ts \
  packages/services/admin-ui/test/clients.test.ts packages/services/webmail/test/settings-auth.test.ts
```
