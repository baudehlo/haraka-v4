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

## PS2. Combined binary `appendRaw` RPC + beacon-invalidated delivery metadata caches

- **Decision:**
  1. Add optional `appendRaw` to `AccountDriver` / `AccountStore`, implemented by `@haraka/store-sqlite` when store
     processes own their `blob-pack` shards. One binary-framed RPC transfers raw message octets once; the store process
     writes the blob to its local shard while concurrently building `MessageIndex` (if not supplied), assigns
     `threadId`, and appends inside one group-commit round. Non-sharded/memory/postgres/s3 drivers omit `appendRaw` and
     fall back cleanly to `blobWriter()` + `append()`.
  2. Cache per-account delivery metadata in workers (bounded LRU of 10,000 accounts, closed on `drain()`):
     - `@haraka/deliver`: open `AccountStore` handle + mailbox list (`INBOX`, `\Junk`, named folders), invalidated
       immediately on `mailbox-create`/`mailbox-rename`/`mailbox-delete`/`mailbox-update` or resync `ChangeBeacon`s,
       with one retry on stale `STORE_NO_MAILBOX`. `LocalDelivery.index` is built lazily so deliveries without active
       Sieve scripts or index-inspecting hooks skip worker-side MIME parsing.
     - `@haraka/sieve`: active Sieve script (when backed by `metadataScriptStore`) and parsed JMAP `VacationResponse`
       record (with `fromDate`/`toDate` still evaluated against `now()` in memory), invalidated immediately on
       `metadata` or resync `ChangeBeacon`s.
  3. `haraka/src/store-service.ts` passes `onEvent` to `createStoreService` only when `ctx.kernel.plans()` has at least
     one registered store observe hook, eliminating a redundant `mailboxes()` RPC on every `append`/`appendRaw`.
- **Why:** Profiling showed 15 store RPCs and 2 full MIME parses per delivered message (SMTP `DATA` Sieve refusal check,
  delivery Sieve + vacation checks, `open`, `blob.put`, `mailboxes`, `blob.has`, `append` with full `MessageIndex`
  JSON, plus `onEvent`'s `mailboxes`). Collapsing to 1 binary RPC + 1 MIME parse nearly doubles single-worker delivery
  throughput and cuts 4-worker CPU/msg from 2.50 ms to 1.55 ms.
- **Alternatives:** TTL-based metadata cache (stale window on newly created mailboxes or activated Sieve scripts;
  `ChangeBeacon` invalidation is immediate across all workers via `IpcNotifierHub`).
- **How to change:** Remove `d.appendRaw` attachment in `packages/storage/store-sqlite/src/rpc.ts` to revert to
  `blobWriter` + `append`; pass a custom non-metadata `ScriptStore` to bypass Sieve script caching.

## PS3. Sharded FTS5 indexer pool in the supervisor (`[search] processes`)

- **Decision:** Add `shards` to `startFts5Process` (`@haraka/search-fts5`), routing each account by
  `searchShardOf(account, shards)` (SHA-256 mod `shards`, matching `store-sqlite`'s `shardOf`) across a pool of lazily
  forked FTS5 child processes. Add `store.ini [search] processes` (default `0`, meaning match `[processes] count`). The
  supervisor's `sharedIndexer` uses that sharded pool, while workers keep a single lazy `startFts5Process({ dir })`
  that forks zero processes on boot and opens `.fts.sqlite` WAL files only when answering a search query.
- **Why:** P23 consolidated FTS5 indexing into one supervisor process, which saturates a single core under 8+ accounts
  at multi-thousand msg/s. Because each account already has its own `.fts.sqlite` file, sharding by account hash gives
  every account a single FTS5 writer with parallel tokenization and B-tree inserts across cores while keeping worker
  boot RAM unchanged and preventing synchronous FTS5 work from blocking mail store commits.
- **Alternatives:** Running synchronous FTS5 indexing inside each store process (would block mail/blob group commits on
  the store process loop, violating 08 §6.2); per-worker FTS5 indexers (wastes worker RAM and races on every change).
- **How to change:** Set `[search] processes = 1` in `store.ini` to revert to a single supervisor FTS5 process, or set
  `[main] search = none` to disable FTS5 indexing.


