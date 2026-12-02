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
node --test packages/services/auth/test/admin.test.ts packages/services/auth/test/directory-sqlite.test.ts \
  packages/protocols/jmap/test/submission-envelope.test.ts packages/protocols/jmap/test/sharing-api.test.ts \
  packages/protocols/dav/test/itip.test.ts packages/storage/store/test/engine.test.ts packages/kernel/haraka/test/quota.test.ts \
  packages/protocols/sieve/test/runner.test.ts packages/services/auth/test/web.test.ts
npm run ci
```
