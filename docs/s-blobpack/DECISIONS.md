# s-blobpack: decisions

Each entry: decision, why, the main alternative, how to change it.

## P1. Blob pack layout: segment files plus a SQLite index

`<dir>/segments/<10-digit id>.seg` hold records (52-byte header: magic `HBP1`, flags, u64 length, sha256, crc32 of
the header; then the bytes). `<dir>/index.sqlite` maps sha256 → (segment, offset, length, touched) and keeps each
segment's state (`active`/`sealed`/`dead`), owner and durable `end`. `<dir>/tmp/` holds spools.

- **Why:** B5 asks for shared append-only segments, one fsync per batch, and an index in SQLite. A self-describing
  record makes the segments the source of truth: the index can be rebuilt from them (`blob-pack rebuild`).
- **Alternative:** an index inside the segments (a footer per sealed segment) with no SQLite. Lookups would need an
  in-memory map rebuilt at start and shared across processes some other way.
- **Change:** `packages/storage/blob-pack/src/record.ts` (format, versioned by the magic) and `catalog.ts`.

## P2. Durability: a commit resolves after its batch is fsynced, then indexed

Writers buffer in memory (1 MiB, then a spool file). Commits queue; one flusher writes a batch at the end of the
process's active segment, fsyncs it (libuv: F_FULLFSYNC on macOS), then indexes the batch in one SQLite transaction
and resolves. Commits that arrive during the fsync form the next batch. The index runs `synchronous=NORMAL`: a
commit lost to power loss is found again by scanning the segment from its `end` at the next open.

- **Why:** one F_FULLFSYNC (~4–6 ms here) per batch instead of one per blob; the SQLite commit never blocks on a
  sync.
- **Alternative:** `synchronous=FULL` on the index (a second blocking flush per batch), or a fixed batching window.
- **Change:** `createPackBlobStore` options `batchBytes`, `spoolBytes`; the `PRAGMA`s in `Catalog`.

## P3. Several processes share one directory; each appends only to its own segment

The protocol processes (one per core) each open the directory. Each takes its own active segment, owned by
`pid:boot:token`. Rows are inserted only in a transaction that sees the segment still `active` at the expected `end`.
A segment whose owner is dead (pid gone, or a different boot) is recovered at the next open or sweep: its tail is
fsynced, scanned and indexed, and it is sealed. A wrong "dead" verdict costs the live writer one retry in a new
segment, never a blob.

- **Why:** blob-fs is multi-process safe; the pack must be too. SQLite WAL gives cross-process transactions.
- **Alternative:** one blob process per node serving the others over a socket (an extra hop on every commit and read).
- **Change:** `ownerAlive` and `Catalog.commitBatch` in blob-pack.

## P4. Deduplication and GC safety (the blob-fs GC lesson)

A commit of bytes already indexed refreshes `touched` and returns `created: false`, with no write; bytes in flight
in the same process wait for that batch. `sweep` deletes a row only when `referenced` rejects it **and** it is
untouched for `graceMs`, in one statement (`DELETE … WHERE touched < cutoff`), so a dedup touch and a delete cannot
interleave. Compaction then runs in the background: live records of sparse sealed segments (`compactBelow`, default
0.5 of the segment) are copied through the normal batches and their rows moved with `WHERE segment = old AND offset
= old`; the old file is unlinked only after a `synchronous=FULL` commit marks it `dead`, which makes every move
durable first. A copy carries a "moved" flag, so recovery never indexes a copy whose move did not commit (it would
resurrect a deleted blob). Readers keep their file descriptor, so a stream opened before a compaction reads to the
end.

- **Why:** the store commits a blob before the row that references it; GC must not remove it in between, and
  compaction must not lose a row that moves while deliveries continue.
- **Alternative:** reference counts in the index (needs the mail store to report every unlink; the contract has
  only `sweep`).
- **Change:** `sweep`, `compact`, `compactSegment` in `store.ts`.

## P5. Defaults: 64 MiB segments, compaction below 50% live, 16 MiB per batch

- **Why:** a 64 MiB segment holds ~6,000 typical messages; compaction at half live rewrites at most 2× the live data
  over time. 16 MiB caps one batch's latency.
- **Change:** store.ini `[pack]` `segment_size`, `compact_below`, `batch_size`, `spool_size` (`packConfigShape`).

## P6. `blob-fs` stays the default; `blob = pack` is opt-in

Numbers (STATUS.md): pack takes 3,300 new 10 KB blobs/s at 32 writers and 8,000–9,900 at 128 (F_FULLFSYNC); blob-fs
150–240. On the full delivery path pack reaches 1,000 msg/s with store-sqlite in-process and 590–810 through a
store process on this machine; blob-fs stays below 240 in every shape.

- **Why keep fs the default:** a small install delivers a few messages per second; one file per blob is simpler to
  inspect, back up (rsync), and repair by hand, and it has the longer test history. Pack's gain shows only under
  concurrent load.
- **Alternative:** pack by default. Switch when a deployment needs >200 new msg/s per node or has millions of small
  files.
- **Change:** `storeConfigShape.main.blob` default in `packages/storage/store/src/config.ts` (s-server/t2-store own it).

## S1. store-sqlite `fullfsync`: commits in shared rounds, each WAL fsynced off the loop

With `fullfsync`, an account file runs `synchronous=NORMAL` (COMMIT writes the WAL, no sync) and its WAL is fsynced
by libuv (F_FULLFSYNC on macOS) on the thread pool before any call of the group resolves. Commits run in rounds
shared by every account file of the driver (`CommitRounds`): a round commits every group that is ready, then syncs
those WALs together; groups that become ready meanwhile keep taking calls and go in the next round. No COMMIT runs
while a sync is in flight. A failed fsync poisons that account's GroupCommit (later calls fail until reopened).
Checkpoints keep F_FULLFSYNC (`fullfsync`, `checkpoint_fullfsync` on the connection).

- **Why:** through a store process, APPEND of 10 KB messages ran at ~160 msg/s with F_FULLFSYNC, groups of 1.0 call.
  SQLite's F_FULLFSYNC inside COMMIT blocked the store process's loop ~5 ms per commit, and the macOS unix socket
  buffers 8 KiB, so less than one 13 KB request arrived per commit. With several account files a second effect
  showed: on APFS a write during any F_FULLFSYNC stalls for milliseconds (measured: COMMIT p50 0.2 ms alone, 4–6 ms
  with 7 other files syncing), so commits must not overlap syncs. Measured after: groups of 8–30 calls (the
  regression test asserts ≥4); rates in STATUS.md.
- **Durability:** the same as SQLite's own `synchronous=FULL` + `fullfsync`, which F_FULLFSYNCs the WAL at commit;
  here the fsync runs on another thread and the reply waits for it. NORMAL still syncs around checkpoints.
- **Tried and dropped:** one F_FULLFSYNC of a barrier file after each file's plain fsync (relies on the drive flush
  covering other files; plain fsync blocks the loop): slower under the same load.
- **Alternative:** one SQLite file for all accounts of a store process (one fsync per round, changes the 08 §11.2
  layout).
- **Change:** `CommitRounds`/`GroupCommit` (`group-commit.ts`) and `walSyncer` in `driver.ts`. `fullfsync: false`
  keeps the old path (FULL with SQLite's plain fsync on the loop; on macOS it stops at the drive cache).

## S2. The RPC keeps sending the whole message index

Investigated: the 13 KB frame of a 10 KB message carries `index.text.body`. Stripping it did not change throughput
once S1 was in (2,514 vs 2,265 msg/s through a store process, same run), and store-side BODY/TEXT search reads it
until a SearchIndex is wired (s-search). The frame format is unchanged; no changes.md row.

- **Alternative:** move `text` to the SearchIndex path only (s-search's call; it changes what the store persists).

## P7. A process drops its cached read handle of a segment another process retired

Each process keeps up to 16 read-only segment handles open (LRU). A compacting process unlinks a retired segment
file, but the kernel frees its blocks only when every handle in every process is closed. A process that read
nothing new kept its handle (and the disk space) until the LRU evicted it, that is until it had read 16 other
segments.

- **Why:** the catalog is the one thing every process already polls. SQLite's `PRAGMA data_version` (one prepared
  statement, about 4 µs) says whether another connection committed since the last read; only then is it worth
  looking up the cached segments' rows (`dead`, or the row gone: retired elsewhere).
- **Decision:** before a read takes a cached handle or opens a segment, the store checks `Catalog.changed()` and
  drops the retired segments' handles; an unref'd 60 s timer does the same in a process that reads nothing.
- **Alternative:** `fs.watch` on `segments/` (platform-dependent events, another handle to close); an inode check
  per cached handle on each read (two syscalls per read, and a retired segment's handle is never reused: no row
  points into it any more).
- **Change:** `sweepRetired` and `RETIRED_SWEEP_MS` in `src/store.ts`, `changed()` in `src/catalog.ts`; the test
  `test/read-cache.test.ts` runs a second process.
