# sec-auth: status

Security review of authentication and sessions. Findings: [FINDINGS.md](FINDINGS.md); decisions:
[DECISIONS.md](DECISIONS.md); requests to other owners: [requests.md](requests.md).

## Done

- A1–A11 fixed with tests; secrets in logs probed (sound); A6 completed with the `admin.token` file (R1). See
  FINDINGS.md.

## Open (for the owner)

- Password change keeps app passwords and OAuth grants (FINDINGS "Checked and found sound"): a product choice.
- LDAP logins have no decoy timing (A8 residual).

## Re-run

```sh
node --test packages/services/auth/test/tenant-boundary.test.ts packages/services/auth/test/app-password-limits.test.ts \
  packages/services/auth/test/http-auth-paths.test.ts packages/services/auth/test/account-oracles.test.ts \
  packages/services/auth/test/oauth.test.ts packages/services/auth/test/oidc.test.ts packages/services/auth/test/web.test.ts \
  packages/services/auth/test/directory-basic.test.ts packages/kernel/haraka/test/admin-token.test.ts \
  packages/services/auth/test/secrets-in-logs.test.ts
```
