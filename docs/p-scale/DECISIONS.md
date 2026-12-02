# p-scale decisions

## PS1. Per-store-process `blob-pack` shards (`<pack.dir>/shard-<i>/`)

- **Decision:** When `store.ini` selects `driver = sqlite`, `blob = pack`, and `[processes] count > 0`, each store
  process `i` owns an exclusive `blob-pack` shard at `<pack.dir>/shard-<i>/` (`exclusive: true`) and serves blob RPCs
  (`blob.put`, `blob.begin`/`blob.chunk`/`blob.commit`/`blob.abort`, `blob.get`, `blob.has`, `blob.size`, `blob.delete`,
  `blob.list`, `blob.sweep`) over its existing Unix socket using length-prefixed binary framing (`[u32be jsonLen][u32be
  binLen][json][bin]`). `BlobStore` gains an optional `forAccount?(account)` shard selector; `StoreService` routes
  per-account reads, writes and `verify` through it, and automatically copies cross-shard blobs into the destination
  account's shard on `append`/`replace`.
- **Why:** Previously every worker opened the single shared `<pack.dir>/index.sqlite` file, contending on SQLite's
  write lock (`commitBatchUnblocked` timer sleeps), invalidating each other's page cache, and issuing `syncFile` and
  `checkpointFile` RPCs. With one exclusive writer per store process, catalog commits run synchronously without
  cross-process lock polling, segment fsyncs join that store process's local `CommitRounds`, and binary framing avoids
  base64 overhead for message payloads.
- **Trade-off:** Content-addressed deduplication is per store shard rather than global across shards. Identical blobs
  delivered to accounts on different shards (or copied across shards via sharing/JMAP) are stored once per shard.
- **Alternatives:** One dedicated blob-pack process for all shards (still a single catalog lock); workers writing to
  per-worker shards (reads would need a global lookup table or cross-worker fan-out).
- **How to change:** Set `[processes] count = 0` (single unsharded `<pack.dir>/index.sqlite` in the server process) or
  select `blob = fs|s3|memory`. To revert sharding for `count > 0`, omit `pack` in `storeProcessOptions` in
  `packages/kernel/haraka/src/store-service.ts`.
