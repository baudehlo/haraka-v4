# sec-auth: status

Security review of authentication and sessions. Findings: [FINDINGS.md](FINDINGS.md); decisions:
[DECISIONS.md](DECISIONS.md); requests to other owners: [requests.md](requests.md).

## Done

- A1–A8 fixed with tests (see FINDINGS.md table).

## In progress / next

- Client ID metadata document fetch: SSRF through DNS names that resolve to private addresses, unbounded body.
- OAuth refresh-token reuse detection; consent `pending` bound to the session.
- JMAP/DAV directory fallbacks that bypass the `Authenticator`.
- Secrets in logs: black-box probe over SMTP/IMAP/POP3/ManageSieve/HTTP at debug level.

## Re-run

```sh
node --test packages/auth/test/tenant-boundary.test.ts packages/auth/test/app-password-limits.test.ts \
  packages/auth/test/http-auth-paths.test.ts packages/auth/test/account-oracles.test.ts \
  packages/auth/test/oauth.test.ts packages/auth/test/oidc.test.ts packages/auth/test/web.test.ts
```
