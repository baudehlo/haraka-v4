# perf-storage Status

## Done

1. **Opt 3 — `store-sqlite` idle-read bypass of `GroupCommit`:**
   - Added optional `runRead` to `EngineDriverOptions` (`packages/storage/store/src/core/driver.ts`).
   - Added `GroupCommit.read()` (`packages/storage/store-sqlite/src/group-commit.ts`) and wired `driver.ts` (both mail and groupware reads).
   - Idle `status()` latency dropped from 63.62 µs → 9.14 µs (7.0× faster with `--group-commit-ms 2 --fullfsync`).
2. **Opt 4 — `toMessage` skip `message_body` join + prepared search statements:**
   - Split `withBody` from `withIndex` in `Tables.messages`/`scan`, `StoreEngine.metaPage`/`sortRows`, and `SqliteTables`.
   - Fast-pathed `'[]'` and `'["\\Seen"]'` flag parsing in `SqliteTables`.
   - Added bounded LRU statement cache (`#searchStmts`, cleared on close) in `SqliteTables.search`.
   - Pre-prepared `candidatesAll`/`candidatesBox` in `packages/storage/search-fts5/src/account-index.ts`.
3. **Opt 5 — `@haraka/message-index` hot path:**
   - Streaming 256-codepoint `preview()` in `text.ts` (102.5× faster on 80 KB bodies).
   - ASCII fast path in `casemap()` in `collation.ts` (40.6× faster on ASCII strings).
   - Verified `decodeWords()` short-circuit (`!text.includes('=?')`) in `encoded-word.ts`.
4. **Opt 9 — IMAP encoder `Writer`:**
   - Rewrote `packages/protocols/imap/src/encoder/writer.ts` on a growable `Uint8Array`, direct ASCII fast paths for `raw`/`string`/`astring`, and hoisted `TextDecoder('utf-8', { fatal: true })` (2.47× faster on 10k FETCH responses).
5. **Opt 10 — JMAP `AccountView`, `Email/query` & `Mailbox/get`:**
   - Maintained `byMailbox` index + modseq-keyed `#countsCache` in `packages/protocols/jmap/src/view.ts`.
   - Precompiled filter predicates and top-level `inMailbox` scoping in `packages/protocols/jmap/src/mail/query.ts` (3.66× faster).
   - Eliminated redundant `myRights` RPCs and parallelized `getAcl` in `packages/protocols/jmap/src/mail/mailbox.ts` (9.5×–10.8× faster).
6. **Opt 6 — `@haraka/blob-pack` read-FD LRU & PRAGMA overhead:**
   - Refcounted 16-handle read-only segment LRU + direct single-read path (`<= 64 KiB`) in `packages/storage/blob-pack/src/store.ts` (3.5× faster 4 KB blob reads: 13.9k → 48.9k reads/s).
   - Lazy `PRAGMA busy_timeout` tracking in `packages/storage/blob-pack/src/catalog.ts`.
7. Updated `packages/storage/store-sqlite/README.md` and `packages/storage/blob-pack/README.md`.

## Gaps

- None.

## Re-run Commands

- `npm run ci`
- `node conformance/store/sqlite-bench.ts --calls 500 --seconds 1 --accounts 1 --concurrency 8 --group-commit-ms 2 --fullfsync`
- `node conformance/imap/perf.ts --messages 5000 --store sqlite --repeat 3 --idle-sessions 0 --selected-sessions 0 --client inline --port 0`
