# perf-storage Decisions

## PS1 — `GroupCommit.read()` waits on `#pending` syncs as well as `#group`

- **Decision:** In `packages/storage/store-sqlite/src/group-commit.ts`, `GroupCommit.read()` executes directly only when `#group === null && #pending.size === 0 && !#failed`. When `#group !== null`, it joins the open group; when `#pending.size > 0`, it awaits `Promise.all(this.#pending)` and re-checks before reading.
- **Why:** With `fullfsync` (`CommitRounds`), a group's `COMMIT` finishes before its WAL `F_FULLFSYNC` finishes. If a read ran immediately after `COMMIT` while sync was still in flight and the sync subsequently failed, the read could observe uncommitted-to-platter state that is lost on crash. Waiting on `#pending` preserves the exact crash-durability contract while still bypassing `GroupCommit` on all idle reads.
- **Alternative:** Bypass whenever `#group === null`. Rejected because it weakens durability guarantees when `fullfsync` syncs fail.
- **How to change:** Remove the `#pending.size` check in `GroupCommit.read()` if eventual durability on reads is ever desired.

## PS2 — Optional `withBody` parameter on `Tables.messages` and `Tables.scan`

- **Decision:** Add optional `withBody?: boolean` (defaulting to `withIndex` in `SqliteTables`) to `Tables.messages` and `Tables.scan` (`packages/storage/store/src/core/tables.ts`). `StoreEngine.metaPage` passes `want.has('index')`; `StoreEngine.sortRows` passes `false`.
- **Why:** Existing `Tables` implementations (`MemoryTables`, tests) keep working unchanged without a breaking signature change, while `SqliteTables` skips joining `message_body` on IMAP `ENVELOPE`/`BODYSTRUCTURE`/`PREVIEW` fetches, JMAP `AccountView` loads, and `SORT`.
- **Alternative:** Separate `IndexMode` enum (`'none' | 'meta' | 'full'`). Rejected because an optional boolean preserves backward compatibility with existing callers and keeps `MemoryTables` untouched.
- **How to change:** Replace `(withIndex, withBody?)` with a mode union in `packages/storage/store/src/core/tables.ts` and its two implementations.

## PS3 — Bounded LRU (256) for `SqliteTables.search` prepared statements

- **Decision:** Keep a separate bounded LRU map (`#searchStmts`, default 256, configurable via constructor) in `SqliteTables` instead of putting dynamically shaped `search()` SQL into unbounded `#stmts`, and clear both maps in `clearCache()` on account close.
- **Why:** Fixed statements in `#stmts` are finite (~30 queries), whereas `search()` prefilter combinations vary by query shape and could grow without bound over long-lived processes.
- **Alternative:** Cache in `#stmts` unbounded, or re-prepare every call. Unbounded risks memory growth; re-preparing wastes SQLite parse/compile CPU on every search page.
- **How to change:** Adjust `MAX_SEARCH_STMTS` in `packages/storage/store-sqlite/src/tables.ts`.

## PS4 — Refcounted read-only `FileHandle` LRU (16) and 64 KiB direct read in `@haraka/blob-pack`

- **Decision:** Cache up to 16 read-only segment `FileHandle`s in an LRU map with per-entry refcounts (`refs`, `closing`) in `packages/storage/blob-pack/src/store.ts`. Reads of `<= 64 KiB` use the cache (and perform a single `readAt` of `HEADER_BYTES + want` when `from === 0`); larger reads keep streaming via `createReadStream`. Eviction on LRU overflow, `removeSegmentFile()`, and `close()` defers `handle.close()` until `refs === 0`, and `close()` awaits all pending handle closes.
- **Why:** Eliminates per-blob `open()`/`close()` and `Readable.toWeb` overhead for typical emails while preventing `EBADF` races under concurrent reads and guaranteeing zero leaked fds on eviction, compaction, or shutdown.
- **Alternative:** Cache handles for streaming reads too. Rejected because `FileHandle.createReadStream` owns and closes its `FileHandle` on stream completion/abort.
- **How to change:** Adjust `READ_CACHE_LIMIT` or `SMALL_READ_BYTES` in `packages/storage/blob-pack/src/store.ts`.

## PS5 — Lazy `busy_timeout` tracking in `Catalog`

- **Decision:** Track the active `PRAGMA busy_timeout` value in `Catalog.#busyTimeout` and only execute `PRAGMA busy_timeout = ...` when switching between non-blocking `commitBatchUnblocked()` (`0`) and blocking writes (`BUSY_TIMEOUT_MS`), rather than toggling twice on every `#tryBegin()`.
- **Why:** Eliminates two SQLite `PRAGMA` executions per batch commit while keeping identical lock behavior for every other write method (`touch`, `delete`, `newSegment`, `seal`, `forget`, `repoint`, `#tx`).
- **Alternative:** Keep toggling in `#tryBegin` `finally`. Rejected because it accounted for 6.6% self CPU in the `blob-pack` profile.
- **How to change:** Restore `finally { this.db.exec(...) }` in `Catalog.#tryBegin()`.

## PS6 — JMAP `Mailbox/get` skips `myRights` RPC when already known

- **Decision:** In `packages/protocols/jmap/src/mail/mailbox.ts`, `Mailbox/get` skips `account.store.myRights()` when neither `myRights` nor `shareWith` is requested, uses `mb.myRights` directly when present (sharing `MailView`), and uses `SUPPORTED_RIGHTS.mailbox` for `account.isOwn` without a sharing overlay. Remaining `getAcl` calls run concurrently via `Promise.all`.
- **Why:** Avoids N+1 serial store RPCs per `Mailbox/get` while preserving exact sharing and ACL semantics.
- **Alternative:** Always call `account.store.myRights()` in `Promise.all`. Rejected because even parallelized RPCs are redundant when `mb.myRights` or ownership already determines rights.
- **How to change:** Remove the fast path in `mailbox.ts:get` and unconditionally await `account.store.myRights(mb.id, ctx.signal)`.
