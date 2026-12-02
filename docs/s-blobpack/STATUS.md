# s-blobpack: STATUS

Branch `s-blobpack`. Owns `packages/storage/blob-pack`, `conformance/blob/**`, and (from the parent, mid-run)
`packages/storage/store-sqlite`. Decisions: [DECISIONS.md](DECISIONS.md). Requests for other owners: [requests.md](requests.md).

## Done

- **@haraka/blob-pack** `createPackBlobStore({ dir, segmentBytes?, spoolBytes?, batchBytes?, compactBelow?,
  pageSize? })`: B5. Shared append-only segment files, one fsync per batch (group commit), SQLite index (id →
  segment, offset, length), content-addressed dedup, range reads, multi-process (each process appends to its own
  segment), recovery of dead writers' tails, adoption of unindexed files, GC by `sweep` + background compaction,
  `verify`/`repair`, CLI `node packages/storage/blob-pack/src/cli.ts verify|repair|rebuild <dir>`, store.ini `[pack]`
  shape (`packConfigShape`, `packOptions`). Passes the blob conformance kit unchanged (two configurations).
- **conformance/blob**: `blobCrashTest` (kill -9 of N writer processes + a sweeping/compacting process sharing one
  directory; checks every acknowledged blob byte for byte, deletes, torn reads in the children, `verify`, and the
  final sweep), `pack-bench.ts` (blob alone and the full delivery path: new blob + APPEND via store-sqlite in-process
  or through store processes, 1/8 accounts), crash targets for store-sqlite (fullfsync) + blob-pack (host kill and
  store-process kill, run through t2-store's `storeCrashTest`).
- **store-sqlite** (`fullfsync`): commits in rounds shared by every account file, WAL fsynced off the loop, no commit
  during a sync (decision S1). Fixes the ~160 msg/s store-process APPEND of 10 KB messages (groups of 1.0 call).
  Regression test `packages/storage/store-sqlite/test/throughput.test.ts` asserts groups batch (≥4 calls per commit).
  A store process now exits when the process that forked it goes away (IPC disconnect); before, a killed protocol
  process left its store processes running.
- **Found and fixed while testing:** a compaction copy in an unindexed tail was indexed as a new blob by recovery
  (a deleted blob came back; caught by the crash kit) → copies carry a flag; processes opening a new directory at
  once got `database is locked` (busy_timeout set after the WAL switch); a sweep in one process removed another
  live process's spool file → spool names carry pid and boot; close during a compaction used a closed index.

## Numbers (macOS arm64, APFS, Node 24.22.1; fsync = F_FULLFSYNC, see below)

The machine is shared with 7+ agents, Docker (OrbStack) and Spotlight; load average 30–60 during every run, disk at
~10k IOPS from others. Treat absolute numbers as lower bounds; the same run is noisier by ×3–5 from one minute to
the next. New 10 KB messages, `node conformance/blob/pack-bench.ts`.

**Blob store alone** (new blobs/s; p50 ms). Run at load ~40 (21:56):

| writers | pack | blob-fs |
| --- | --- | --- |
| 1 | 120 (8.0) | 42 (21) |
| 8 | 777 (9.0) | 115 (68) |
| 32 | 2,673 (10.6) | 145 (210) |
| 128 | 6,959 (12.5) | 148 (873) |

Earlier runs at lighter load: pack 3,271–3,399 at 32 writers and 8,763–9,864 at 128; blob-fs 153–238.

**Full delivery path, final code** (new blob + APPEND, store-sqlite `fullfsync`, 128 writers, msg/s, two runs;
load 25 → 10, the quietest window of the night; [results/final-0948](results/final-0948)):

| store-sqlite | accounts | pack | memory blobs (ceiling) |
| --- | --- | --- | --- |
| in-process | 1 | 756 / 2,463 | 1,559 / 4,254 |
| in-process | 8 | 1,356 / 1,932 | 2,027 / 3,017 |
| 1 store process | 1 | 718 / 589 | 2,561 / 2,584 |
| 1 store process | 8 | 730 / 812 | 1,016 / 1,042 |

blob-fs on the same path: 60–200 msg/s in every shape (grid runs). Before S1 (same harness, store process): 1 account
pack 120, memory 169; 8 accounts pack 107, memory 161. An intermediate S1 design (barrier flush) measured 2,215
(1 account) and 856 (8 accounts) with pack through a store process at load ~45; the A/B against the final design at
equal load favoured the final one (8 accounts, memory blobs: 1,142/1,261 vs 855/857), so the 2,215 is noise in its
favour. A run at load ~50 ([results/grid-2210-load50](results/grid-2210-load50)) gave 1/4 to 1/3 of these.

- **Target ≥1,000 new msg/s per node with F_FULLFSYNC:** met with blob-pack in-process (1 and 8 accounts, 1,356–
  2,463). Through a store process it is not met on this machine: 589–812 with pack, while memory blobs reach
  1,016–2,584. The gap is the two processes' F_FULLFSYNCs: the protocol process flushes blob batches while the store
  process commits, and on APFS a write during any F_FULLFSYNC stalls. blob-fs never exceeds ~240.
- **F_FULLFSYNC:** libuv's `fsync`/`fdatasync` on macOS is F_FULLFSYNC (measured: Node `FileHandle.sync()` 3.8 ms
  per 10 KB write, Python `os.fsync` 0.07 ms, `fcntl(F_FULLFSYNC)` 3.7 ms). So blob-fs's earlier numbers (wp5d) were
  already F_FULLFSYNC, and every blob-pack number here is.
- **Group commit works:** at 128 writers a blob batch carries ~50–100 commits; store-sqlite groups 8–30 calls.

## Crash results

- `CRASH_ITERATIONS=10`, blob kit (3 writers + 1 compacting sweeper, one directory): 10/10, 1,134 acknowledged
  blobs, 166 acknowledged deletes, 0 failures. Planted bugs (lost, torn, resurrected, unlisted) are all reported
  (`crash.test.ts`, lossy fixture).
- store-sqlite (fullfsync) + blob-pack, t2-store's `storeCrashTest`: host kill 10/10 and store-process kill 10/10,
  0 failures.

## Gaps

- Through a store process, pack + store-sqlite stays below 1,000 msg/s here (see Numbers). Next levers, in order:
  measure on Linux (no F_FULLFSYNC, larger unix-socket buffers); let the store process flush the blob segment in
  its round (blob writes through the store process, one flush for both); one SQLite file per store process.
- `blob = pack` is not wired into the server: `packages/kernel/haraka/src/store-service.ts` is s-server's (requests.md #1).
- Power loss: not testable on macOS. Recovery after a lost index commit is tested by editing the index (tail
  re-scan, adoption), not by cutting power.
- Owner liveness is pid + boot time; a misjudged owner costs a retry, never a blob.
- Two-process races (a sweep's delete racing a dedup touch in another process, two compactions of one segment)
  are safe by construction (conditional SQL) but only exercised by the crash kit, not by targeted tests.
- `index.text.body` still travels in every APPEND frame (decision S2).

## Incident

Twice (≈22:25 and ≈23:55) I removed "stale" directories in `$TMPDIR` by glob (`h4x-*`, `h4p-*`, `h4pc-*`, `h4pp-*`,
`h4tp-*`, `haraka-v4-pack-*`, `haraka-v4-blob-pack-*`). My tests were already on main, so main's concurrent CI used
the same prefixes; the deletes most likely caused main's `attempt to write a readonly database` (store-sqlite
throughput test) and `writer exited 1 before ready` (blob crash test). Since then: delete only exact paths my own
runs created; my test temp dirs carry `blobpack` in their prefix.

## Re-run

```sh
npm ci && npm run ci
node --test packages/storage/blob-pack/test/*.test.ts
CRASH_ITERATIONS=300 node --test packages/storage/blob-pack/test/crash.test.ts packages/storage/blob-pack/test/store-crash.test.ts
node conformance/blob/pack-bench.ts --drivers pack,fs --concurrency 1,8,32,128 --seconds 3
node conformance/blob/pack-bench.ts --drivers pack,fs,memory --concurrency 32,128 --full --fullfsync \
  --store-processes 0|1|2 --accounts 1|8
node packages/storage/blob-pack/src/cli.ts verify <dir>
```

## Sources (clean-room)

SQLite documentation (WAL, `synchronous`, `fullfsync`, `checkpoint_fullfsync`, locking), Apple fcntl(2) man page
(F_FULLFSYNC), libuv `src/unix/fs.c` behaviour (MIT; measured, not copied), Node.js fs and sqlite docs, the MIT
blob-fs/store-sqlite code in this repo. No AGPL/GPL/LGPL/EUPL source was opened.
