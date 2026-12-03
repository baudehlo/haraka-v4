# sec-deep-r2 status

## Done
- Audited all Round 2 target surfaces: Outbound (MTA-STS, DANE, DSN, TLS-RPT), Mailauth (SPF, DKIM, DMARC, ARC), Rspamd, Web Push (webmail + JMAP), ACME, TOTP, WebAuthn, Search (FTS5 + Postgres), Blob (S3 + FS), Queue FS, and repo-wide HTTP URL / Unix-socket / prototype-pollution surfaces.
- Fixed 8 verified security findings (R2-1..R2-8) systemically using TDD (failing exploit tests first), plus added shared streaming response cap `readLimitedText` in `@haraka/core/public-net`.
- Added repo-wide security guard test suite `test/security/guards.test.ts` (static checks for unsafe `new URL(req.url, base)` and Unix-socket permissions, plus behavioral prototype-pollution fuzzing across JMAP, Groupware, Config, and MTAHooks) and completed prototype key guards in `packages/kernel/legacy/src/connection.ts` and `plugins/external/src/mtahooks/state.ts`.

## Gaps
- None within scope.

## Re-run commands
```bash
npm run format:check && npm run lint && npm run typecheck
timeout 120 npm run test:file -- test/security/guards.test.ts
npm run ci
```
