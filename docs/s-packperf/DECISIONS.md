# s-packperf decisions

## K1. Blob segment fsyncs run in the store process's commit round (`sync` seam + `syncFile`)

- **Decision:** `createPackBlobStore({ sync })` takes the function that makes a batch durable (default: fsync of the
  segment's own handle). store-sqlite's `SqliteDriver.syncFile(file)` (also on the store-process client,
  `StoreClient.syncFile`, sharded by file hash) fsyncs a file in that driver's next `CommitRounds` round, next to the
  WAL syncs. Wiring `sync: (f) => storeClient.syncFile(f)` gives a node one fsync stream: no COMMIT in the store
  process runs while any F_FULLFSYNC of the node is in flight.
- **Why:** the gap (s-blobpack P6) was the protocol process's segment F_FULLFSYNCs overlapping the store process's
  COMMITs; on APFS a write during any F_FULLFSYNC stalls, and COMMIT runs on the store process's loop. This was the
  cheapest lever listed: no bytes cross the socket, only one short request per blob batch (not per blob).
- **Durability kept:** a blob commit still resolves only after an fsync of its segment's bytes (fsync acts on the
  file, whichever process's descriptor issues it) and before the batch is indexed; a failed or lost store process
  fails the batch (`BLOB_IO`), exactly as a failed local fsync does. APPEND still acknowledges only after its COMMIT
  is durable. The kill -9 store kit runs in both shapes (`store-crash.test.ts`).
- **Alternatives:** the store process owns blob writes (blob bytes over the socket, one writer); a cross-process lock
  that keeps writes out of fsyncs. Both are larger; neither was needed for 1 account.
- **Change:** omit `sync` (the default) to fsync in the protocol process again. Not wired into the server yet:
  `packages/kernel/haraka/src/store-service.ts` is s-server's (requests.md).

## Numbers (macOS arm64 APFS, F_FULLFSYNC, 128 writers, 10 KB new messages, one store process, three A/B runs, load 5–42)

`node conformance/blob/pack-bench.ts --drivers pack,memory --concurrency 128 --seconds 3 --full --fullfsync
--store-processes 1 --accounts 1|8 [--sync-via-store]` — raw JSON in [results/](results/).

| accounts | pack, local fsync | pack, `syncFile` | memory blobs (ceiling) |
| -------- | ----------------- | ---------------- | ---------------------- |
| 1        | 562 / 589 / 666   | 1,617 / 1,835 / 1,863 | 2,150–2,714       |
| 8        | 626 / 627 / 630   | 700 / 731 / 754  | 873–962                |

- 1 account: target (≥1,000) met, ×2.8.
- 8 accounts: +15–20 %, ~80 % of the memory-blob ceiling. The ceiling itself is below 1,000 here: one store process
  F_FULLFSYNCs eight WAL files per round. The next lever is one SQLite file per store process (or a shared WAL
  per shard), a store-sqlite schema change outside this budget.
