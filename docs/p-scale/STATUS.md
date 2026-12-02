# p-scale status

## Done

- **Lever 1 (Per-store-process `blob-pack` shards, merged `262d961f`):**
  - Exclusive `<pack.dir>/shard-<i>/` per store process (`exclusive: true`), binary-framed Unix-socket RPC,
    `BlobStore.forAccount?`, cross-shard copy on `append`/`replace`, sharded kill -9 crash kit.
- **Lever 2 (Collapsed local-delivery RPCs + per-account metadata caches, `b0599263`):**
  - Combined binary `appendRaw` RPC writing to the local pack shard, building `MessageIndex` concurrently with commit,
    assigning `threadId`, and appending in one group-commit round (with clean fallback on non-sharded/memory/postgres/s3
    stores).
  - Beacon-invalidated per-account caches in `@haraka/deliver` (open store + mailboxes, lazy `LocalDelivery.index`) and
    `@haraka/sieve` (active script + JMAP `VacationResponse` with in-memory time-window checks), `close()` wired into
    `deliver-service` `drain()`, and `store-service` skips `onEvent` `mailboxes()` lookup when no store hook is registered.
- **Lever 3 (Sharded FTS5 indexing pool + scaling matrix):**
  - `@haraka/search-fts5`: `startFts5Process({ dir, shards })` lazily forks per-shard FTS5 processes routed by
    `searchShardOf(account, shards)`, exposing `pids()`.
  - `haraka` (`store-service.ts`): `store.ini [search] processes` (default `0`, matches `[processes] count`) shards the
    supervisor's `sharedIndexer` across cores while workers fork zero FTS5 processes on boot.
  - `bench/mailbox/run.ts`: added `--store-fsync` CLI option.
  - Tests: `packages/storage/search-fts5/test/sharded.test.ts` + multi-worker IMAP/JMAP search correctness test in
    `packages/kernel/haraka/test/store-service.test.ts`.
  - Local Linux container results: up to **4,253 msg/s at 1.38 ms CPU/msg** on 8 accounts / 4 workers / 4 store+FTS5
    shards (`fsync=false`, vs 2,419 msg/s at 2.50 ms baseline: 1.76× rate, −45% CPU); 16-worker CPU halved (5.62 → 2.80 ms/msg).

## Gaps

- Local container runs oversubscribe 12 Docker CPUs (loadgen shares the box) under concurrent host load; EC2
  verification on a dedicated `2 × c7i.4xlarge` pair is pending parent approval.
- Lever 4 (direct SMTP-to-store bypassing FS queue) was explicitly deferred per task brief.

## Re-run

```sh
node --test packages/storage/search-fts5/test/sharded.test.ts packages/kernel/haraka/test/store-service.test.ts
node --test packages/storage/blob-pack/test/store-crash.test.ts packages/kernel/haraka/test/workers-linux.test.ts
npm run ci
```
