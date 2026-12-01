# sec-auth: status

Security review of authentication and sessions. Findings: [FINDINGS.md](FINDINGS.md); decisions:
[DECISIONS.md](DECISIONS.md); requests to other owners: [requests.md](requests.md).

## Done

- A1–A11 fixed with tests; secrets in logs probed (sound). See FINDINGS.md.

## Next

- MCP stdio operator mode and per-tool scope review beyond x-mcp's; TOTP enrolment edge cases; IMAP URLAUTH
  sharing paths (overlaps sec-access).

## Re-run

```sh
node --test packages/auth/test/tenant-boundary.test.ts packages/auth/test/app-password-limits.test.ts \
  packages/auth/test/http-auth-paths.test.ts packages/auth/test/account-oracles.test.ts \
  packages/auth/test/oauth.test.ts packages/auth/test/oidc.test.ts packages/auth/test/web.test.ts \
  packages/auth/test/public-fetch.test.ts packages/auth/test/directory-basic.test.ts \
  packages/auth/test/secrets-in-logs.test.ts
```
