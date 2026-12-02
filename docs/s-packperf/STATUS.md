# s-packperf status

## Done

- blob-pack `sync` option + store-sqlite `syncFile` (driver and store-process client): blob segment fsyncs run in the
  store process's commit round (DECISIONS K1).
- New-message throughput through a store process, F_FULLFSYNC, 128 writers: 1 account 562–666 → 1,617–1,863 msg/s
  (target met); 8 accounts 626–630 → 700–754 (memory-blob ceiling 873–962). Table in DECISIONS.md.
- Tests: `packages/storage/store-sqlite/test/sync-file.test.ts`, the `sync` seam in `packages/storage/blob-pack/test/pack.test.ts`,
  and the kill -9 store kit with `syncViaStore` (`store-crash.test.ts`). CRASH_ITERATIONS=20: every kit passes.

## Gaps

- 8 accounts through one store process stays below 1,000 on this machine, even with memory blobs: eight WAL
  F_FULLFSYNCs per round. Next lever: one SQLite file (or WAL) per store process.
- Not wired into the server (requests.md #1).

## Re-run

```sh
node --test --test-concurrency=2 packages/storage/store-sqlite/test/sync-file.test.ts packages/storage/blob-pack/test/pack.test.ts
CRASH_ITERATIONS=20 node --test --test-concurrency=1 packages/storage/blob-pack/test/store-crash.test.ts packages/storage/blob-pack/test/crash.test.ts
node conformance/blob/pack-bench.ts --drivers pack,memory --concurrency 128 --seconds 3 --full --fullfsync \
  --store-processes 1 --accounts 1|8 [--sync-via-store]
```
