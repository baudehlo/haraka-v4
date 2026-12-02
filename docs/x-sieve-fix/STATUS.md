# x-sieve-fix status

Fixes for the 8 review findings in commit `7775d673` (RFC 5703 `mime`/`foreverypart`, RFC 6785 `imapsieve`, multi-worker metrics aggregation). Decisions: [DECISIONS.md](DECISIONS.md). Shared-file requests: [requests.md](requests.md).

## Done

| # | Severity | Area | Fix |
| - | -------- | ---- | --- |
| 1 | High | Security / Sharing | `MailView.setMetadata` refuses `/shared/imapsieve/*` for all client views and `/private/imapsieve/*` for non-owners; `imapsieve` ignores `/private/imapsieve/script` on non-owner triggers, loads `/shared/imapsieve/script` strictly from `globalScript`, runs against the actor's scoped `MailView`, and blocks non-owner `redirect`/`notify` |
| 2 | High | DoS | `DEFAULT_IMAPSIEVE_LIMITS` (`maxMessageBytes: 10 MiB`, `maxMessagesPerEvent: 100`) truncates oversized batches and skips oversized messages with warnings |
| 3 | Medium | RFC 6785 §3.1 | Advertises `IMAPSIEVE=<url>` (`sieve_url` or `sieve://<hostname>`) in `CAPABILITY` when `imapSieve` and `metadata` are active |
| 4 | Medium | RFC 6785 §4.1 | `ImapSieveRunner.handle` returns `ImapSieveOutcome`; `APPEND`/`COPY`/`MOVE`/`REPLACE` rewrite `APPENDUID`/`COPYUID` for replaced/expunged messages; `STORE` runs `imapsieve` before pushing tagged `OK` so `#sync` flushes untagged updates first |
| 5 | Medium | RFC 6785 §4.1 | `#storeCmd` computes actual case-insensitive flag deltas (`changedFlags` and per-UID `changedFlagsByUid`) across `+FLAGS`, `-FLAGS`, and `FLAGS` replace |
| 6 | Medium | RFC 5703 §6 | `enclose` no longer copies inner `Message-ID`; generates a unique outer `Message-ID` unless supplied via `:headers` |
| 7 | Medium | Multi-worker reliability | Supervisor scrapes only `ready` workers (plus active `requester`), guards `proc.send` with `safeSend` (callback + try/catch), finishes immediately if no targets remain, and clears scrape timers in `stop()` |
| 8 | Minor | Docs | Updated `packages/kernel/haraka/README.md`, `packages/protocols/imap/README.md`, and `packages/protocols/sieve/README.md` |

## Verification

- `npm run ci`: passed (0 errors, 0 warnings, 248 licences ok, coverage gate ok, build ok):
  - `packages/storage/store`: 100.00% lines / 100.00% branches / 100.00% funcs (100% list)
  - `packages/protocols/sieve`: 99.68% lines / 97.53% branches / 98.80% funcs
  - `packages/protocols/imap`: 99.66% lines / 95.90% branches / 96.89% funcs
  - `packages/kernel/haraka`: 99.65% lines / 95.55% branches / 97.06% funcs

## Re-run

```sh
node --test packages/protocols/sieve/test/mime.test.ts packages/protocols/sieve/test/imapsieve.test.ts packages/protocols/imap/test/imapsieve.test.ts packages/storage/store/test/sharing-units.test.ts packages/kernel/haraka/test/metrics-workers.test.ts
npm run ci
```
