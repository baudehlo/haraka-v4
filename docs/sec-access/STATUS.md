# sec-access STATUS

Branch `sec-access`. Security review of authorization and isolation. Findings: [FINDINGS.md](FINDINGS.md);
decisions: [DECISIONS.md](DECISIONS.md).

## Done

- SA1 (high) tenant admin cross-tenant addresses/logins; SA2 (medium) JMAP Sender and MDN/send From; SA3 (medium) iMIP
  alignment forged by Authentication-Results text; SA4 (medium) mail quota only at delivery; SA5 (low) Sieve `:from`;
  SA6 (low) cookie WebSocket handshakes without an Origin check.
  Each: failing test first, class-level fix, tests per site.

## Gaps

See FINDINGS.md "Not covered in this round" and each finding's residual risk.

## Re-run

```sh
node --test packages/auth/test/admin.test.ts packages/auth/test/directory-sqlite.test.ts \
  packages/jmap/test/submission-envelope.test.ts packages/jmap/test/sharing-api.test.ts \
  packages/dav/test/itip.test.ts packages/store/test/engine.test.ts packages/haraka/test/quota.test.ts \
  packages/sieve/test/runner.test.ts packages/auth/test/web.test.ts
npm run ci
```
