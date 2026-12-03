# sec-deep-r3: Status

## Done

- Audited all six target areas (wire `COMPRESS=DEFLATE`, JMAP `Mailbox/get` & Lever 4 `direct_local` post-perf paths, JMAP Web Push, POP3 & ManageSieve, delivery alias/forwarding/LMTP, legacy v3 compat, plus OAuth redirect validation).
- Implemented 9 systemic security fixes (R3-1 through R3-9), each preceded by a failing exploit/regression test.
- Added repo-wide static/behavioral security guards in `test/security/guards.test.ts` covering `createInflateRaw()` decompression bomb enforcement, legacy `copyConfig`, and queue `jsonNotes`.
- Hardened timing-sensitive write-backpressure tests in `packages/protocols/wire/test/driver.test.ts`.
- Updated `packages/protocols/wire/README.md` and `packages/services/deliver/README.md`.

## Gaps / Follow-ups

- None blocking merge. See `docs/sec-deep-r3/requests.md` for optional CHANGELOG entries and `packages/protocols/jmap/README.md` note on the Web Push subscription cap (not edited directly to avoid cross-branch conflicts outside owned paths).

## Re-run commands

```sh
timeout 120 npm run test:file -- packages/protocols/wire/test/compress.test.ts packages/protocols/wire/test/driver.test.ts
timeout 120 npm run test:file -- packages/protocols/jmap/test/sharing-api.test.ts packages/protocols/jmap/test/push.test.ts packages/protocols/jmap/test/push/webpush.test.ts
timeout 120 npm run test:file -- packages/protocols/managesieve/test/engine.test.ts
timeout 120 npm run test:file -- packages/services/deliver/test/service.test.ts packages/services/deliver/test/lmtp-out.test.ts
timeout 120 npm run test:file -- packages/kernel/haraka/test/direct-local.test.ts packages/kernel/legacy/test/config-memo.test.ts
timeout 120 npm run test:file -- packages/services/auth/test/oauth.test.ts test/security/guards.test.ts
npm run ci
```
