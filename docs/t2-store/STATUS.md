# t2-store: STATUS

Branch `t2-store`. WP5a–d (08 §6, §9): the store contract and conformance kit, store-sqlite with store processes,
store-postgres, blob-fs, blob-s3, notifiers. WP5c and WP5d were built by sub-workers in their own worktrees and merged
here; their notes are [wp5c.md](wp5c.md) and [wp5d.md](wp5d.md).

## Exit check

| Check | Result |
| --- | --- |
| store-sqlite passes the kit (contract, model, backup, upgrade, crash) | yes: in-process and behind 2 store processes over the RPC |
| store-postgres passes the kit | yes: contract, backup, upgrade v1, model (30 runs) and crash; plus a differential test against the memory driver (wp5c.md) |
| 300 × kill -9, sqlite, process running the driver in-process | 300/300, 0 failures: 1,824 APPEND, 19,019 MOVE, 6,774 STORE acknowledgements; 1,827 messages; mean kill 113 ms |
| 300 × kill -9 of a sqlite **store process** under a protocol process | 300/300, 0 failures: 2,504 APPEND, 4,679 MOVE, 1,125 STORE; 2,532 messages; mean kill 110 ms |
| 300 × kill -9, postgres | 300/300, 0 failures: 3,183 APPEND, 9,501 MOVE, 4,624 STORE; 3,189 messages; mean kill 115 ms (host process killed; postgres:17 keeps running) |
| planted bug: resolve before COMMIT | caught on the first kill (3 failures: acknowledged move lost, UIDNEXT and HIGHESTMODSEQ below what clients saw) |
| planted bug: expunge without a change-log entry | caught by the model test after 3 cases (shrunk to 3 steps) |
| 100% on `packages/storage/store/src` | 100/100/100 (26 files) |
| driver cores | store-sqlite 100/100/98.08 (the misses are two socket `error` handlers in rpc.ts); blob-fs, blob-s3, notify 100/100/100; store-postgres 100/100/100 |
| `npm run ci` | passes at 85b45c0 (code); later commits touch docs/t2-store only |

Kill check after every kill: every acknowledged APPEND/MOVE exactly once at its acknowledged place (an in-flight MOVE
at either end), acknowledged `\Flagged` kept, no unknown or duplicated message, no UID or MODSEQ handed out twice,
UIDNEXT above and HIGHESTMODSEQ at or above everything a client saw, `StoreService.verify` clean (SQLite
`integrity_check` and `foreign_key_check` included). Raw output: [results/crash-300-sqlite.txt](results/crash-300-sqlite.txt).

## Numbers (macOS arm64, APFS, Node 24.22.1, machine shared with three other agents)

IPC cost per store call (`status()`, sequential, 5,000 calls): in-process 21.3 µs, through a store process 37.0 µs, so the IPC cost is **~16 µs per call**; pipelined (5,000 concurrent calls) 10.0 µs per call. 08 §6.2 guessed "tens of µs": confirmed.

APPEND msg/s per store process, blob already stored (the store-process share of the M4 budget), group-commit window
2 ms. "fsync" is SQLite `synchronous=FULL` (on macOS fsync does not flush the drive cache); "F_FULLFSYNC" is
`PRAGMA fullfsync`, the real durability cost on macOS:

| mode | accounts | writers | fsync | F_FULLFSYNC |
| --- | --- | --- | --- | --- |
| in-process | 1 | 1 | 7,463 | 239 |
| store-process | 1 | 1 | 5,052 | 242 |
| in-process | 1 | 8 | 19,272 | 1,800 |
| store-process | 1 | 8 | 8,533 | 657 |
| in-process | 1 | 32 | 22,059 | 4,192 |
| store-process | 1 | 32 | 5,496 | 532 |
| in-process | 1 | 128 | 7,723 | 4,608 |
| store-process | 1 | 128 | 2,278 | 395 |
| in-process | 8 | 1 | 2,515 | 196 |
| store-process | 8 | 1 | 3,640 | 191 |
| in-process | 8 | 8 | 4,162 | 184 |
| store-process | 8 | 8 | 4,109 | 199 |
| in-process | 8 | 32 | 11,817 | 669 |
| store-process | 8 | 32 | 2,619 | 139 |
| in-process | 8 | 128 | 16,512 | 2,549 |
| store-process | 8 | 128 | 4,437 | 233 |
| store-process+blob-fs | 1 | 128 | 221 | 180 |

The full table ran while the Postgres worker's tests loaded the machine, so it is noisy. Dedicated F_FULLFSYNC runs
through one store process, 1 account (`--group-commit-ms`): 32 writers 2,815 / 2,883 / 3,064 msg/s and 128 writers
2,750 / 3,858 / 4,307 msg/s for windows of 2 / 5 / 10 ms.

- **M4 proposal (≥ 1,000 msg/s APPEND per store process): met** for the store process: ~2,700–4,300 msg/s from 32
  writers with F_FULLFSYNC, ~5,000 msg/s from 1 writer with plain fsync. One writer with F_FULLFSYNC gets ~240.
- Group commit is what makes it: with F_FULLFSYNC one appender gets ~one commit per 4–8 ms; 128 share a commit.
- The full path with a **new blob per message** is bound by blob-fs (one file fsync per blob): 72–337 msg/s for 1–128
  writers (wp5d.md). M4's 1,000 msg/s for new mail needs a blob pack/segment format with one fsync per batch: not built
  (decision below).
- macOS unix sockets buffer 8 KiB, so requests reach the store process 3 APPENDs (2.6 KB index each) per loop turn.
  The group therefore stays open while requests keep arriving, up to the window (`GroupCommit`); that took 128-writer
  F_FULLFSYNC throughput through a store process from 675 to ~4,100 msg/s. Linux defaults to ~208 KiB: not measured.

Raw: [results/sqlite-bench.json](results/sqlite-bench.json), [results/sqlite-bench-fullfsync.json](results/sqlite-bench-fullfsync.json).

## What was built

- **@haraka/store**
  - `createStoreService({ driver, blobs, notifier, indexer, onEvent?, pageSize?, maxMessageSize?, defaultMailboxes?, gcGraceMs? })`:
    `StoreService` and `AccountStore` over the four driver interfaces. Builds the message index while bytes stream
    through `blobWriter()` (rebuilds it from the blob when the append comes from elsewhere), pages STORE (one MODSEQ per
    page), publishes a beacon after every commit, fires the store observe hooks through `onEvent`, resolves IMAP
    sections to blob ranges (`sectionRange`), BINARY decoding (base64, quoted-printable), SORT, THREAD
    (ORDEREDSUBJECT, REFERENCES per RFC 5256), QRESYNC SELECT, verify (driver + referenced blobs), GC (mark, then
    `BlobStore.sweep` with a grace period).
  - `StoreEngine`: the 08 §6.1 semantics once, over synchronous `Tables` (in-memory and SQLite implement it).
  - In-memory drivers: `createMemoryDriver`, `createMemoryBlobStore`, `createInProcessNotifier`.
  - Pure helpers shared by every driver: flags normal form, mailbox names, the SearchQuery evaluator, UidSet,
    `beaconMatches`, `backupAccount`/`restoreAccount`.
- **@haraka/store-sqlite**: one file per account (`<2 hex of sha256>/<hex name>.sqlite`, created under a temporary
  name and renamed), WAL + `synchronous=FULL` (+ optional `fullfsync`), `GroupCommit` (one writer per file; calls run
  in savepoints of one transaction and resolve after COMMIT; reads join the group), versioned migrations with a frozen
  v1 fixture, verify with SQLite integrity checks. Store processes: `startStoreProcesses` (fork, shard by account
  hash, restart a process that came up), `runStoreProcess`, unix-socket RPC (`serveDriver`, `createStoreClient`:
  NDJSON, multiplexed, pull-based paging, reconnect, STORE_UNAVAILABLE for calls in flight). No worker_threads.
- **@haraka/store-postgres**: StoreEngine's semantics in SQL over `pg`; per-mailbox `SELECT … FOR UPDATE` (ascending ids for COPY/MOVE), then
  the account row's `UPDATE … RETURNING modseq` held to COMMIT, so MODSEQ order is commit order; 40001/40P01 retried;
  versioned migrations under an advisory lock with a frozen v1 fixture; change log as jsonb; LISTEN/NOTIFY notifier
  sending `resyncBeacon` on every (re)connect. Concurrency test: 24 pool lanes + 2 OS processes on one account, 6,000
  calls, 4,847 commits, 0 deadlocks, change-log replay exact. Details in wp5c.md.
- **@haraka/blob-fs, @haraka/blob-s3, @haraka/notify**: see wp5d.md.
- **Conformance kit** (`conformance/store/`): `contractTests` (scenarios for every contract point), `runStoreModel`
  (fast-check, 1–3 concurrent operations per step, restarts; oracle: replaying the change-log entries a step added on
  the previous snapshot must give the next one, plus UID/MODSEQ/UIDVALIDITY rules and verify), `backupTests`,
  `upgradeTests` (`UPGRADE_DATASET` written with each frozen schema), `storeCrashTest` with `hostTarget` (any
  driver) and `storeProcessTarget` (sqlite store process), `blobStoreConformance`, `notifierConformance`, a fixture
  message indexer, and the sqlite benchmark.

## Interface changes

Recorded in [docs/wp0/changes.md](../wp0/changes.md): `BlobStore.sweep` (required), `BlobRange.encoding`, TSDoc of
`AccountDriver.expunge`. Additive exports from @haraka/store: `resyncBeacon`/`isResyncBeacon` (shared by every notifier),
`metaOf`, `metadataName`, the pure helpers listed above.

## Gaps

- Search: `AccountStore.search` evaluates keys in the driver when it declares them, else store-side over the index;
  the SearchIndex candidate → verify path and watermark scan are WP7's. `SearchIndex` is not wired.
- THREADID for new mail: every message starts its own thread (`threadId` null); threading from `ThreadKeys` across the
  account is for JMAP/WP11.
- Quota limits are not enforced (usage only, `limit: null`); `myRights` returns the owner's rights; ACLs are stored
  but not checked.
- QRESYNC `seqMatch` is ignored (allowed: it only narrows VANISHED).
- `select` returns all UIDs (100k = 400 KB); `sort` and store-side search read every index of the mailbox in one call
  per page, not yet bounded for 100k mailboxes (M4 budget work).
- store-sqlite keeps every opened account file open (no LRU); `verify` reads the whole change log.
- Beacons are published by the committing protocol process (AccountStore), not the store process.
- Power loss: not tested (macOS). Linux numbers not measured.
- The message index is a fixture (`conformance/store/fixture-index.ts`) until t2-imap's indexer lands; the service takes
  any `Pick<MessageIndexer, 'builder'>`.
- An unknown account is `STORE_NO_MAILBOX` (no account-level code in WP0).

## Decisions for Matt

1. Blob pack format: 1,000 msg/s of **new** mail per node needs blobs appended to shared segment files with one
   fsync per batch (and compaction for GC), instead of one file per blob. Build it in 4.0, or accept ~300 msg/s new
   mail per node on blob-fs?
2. pg's runtime dependencies `pg-int8` and `split2` are ISC (allowed by licences.policy.json, recorded in
   licences.record.json), but AGENTS.md says "MIT only for anything imported". Accept ISC as MIT-equivalent?
3. Store process count default (08 §11 open 2): measured one process at ≥ 4,000 msg/s with F_FULLFSYNC; half the
   cores looks generous for a single node.

## Re-run

```sh
npm ci && npm run ci                                   # needs Docker (postgres:17, adobe/s3mock, valkey/valkey)
CRASH_ITERATIONS=300 node --test packages/storage/store-sqlite/test/crash.test.ts      # both sqlite kill loops, ~4 min
PROPERTY_RUNS=200 node --test packages/storage/store-sqlite/test/model.test.ts packages/storage/store/test/memory-model.test.ts
node conformance/store/sqlite-bench.ts --calls 5000 --concurrency 1,8,32,128 --accounts 1,8 --seconds 3 [--fullfsync]
```

```sh
CRASH_ITERATIONS=300 node --test packages/storage/store-postgres/test/crash.test.ts      # starts its own postgres:17
CONCURRENCY_OPS=200 node --test packages/storage/store-postgres/test/concurrency.test.ts
```

## Sources (clean-room)

RFC 9051, 3501, 7162, 4315, 6851, 8508, 5256, 5464, 4314, 6154, 8474, 8514, 5032, 2045, 3516, 4469, 5530; SQLite
and Node.js documentation; the MIT trial build (`/Users/matt/Dev/haraka-v4-spike-store`: RESULTS.md, src/store/*).
No AGPL/GPL/LGPL/EUPL source was opened.
