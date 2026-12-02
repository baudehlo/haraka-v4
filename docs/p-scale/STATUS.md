# p-scale status

## Done

- **Lever 1 (Per-store-process `blob-pack` shards):**
  - `@haraka/blob-pack`: added `exclusive` single-writer option (`commitBatch` without cross-process lock polling).
  - `@haraka/store`: added optional `BlobStore.forAccount?(account)` shard selector; `StoreService` routes per-account
    reads, writes and `verify`, and copies cross-shard blobs automatically on `append`/`replace`.
  - `@haraka/store-sqlite`: switched Unix-socket RPC to length-prefixed binary framing (`FrameReader`/`frameWriter`);
    store processes own `<pack.dir>/shard-<i>/` with local `syncFile`; `StoreClient.blobs` exposes the sharded
    `BlobStore` across shards (`blob.put` single-shot up to 512 KiB, streaming above, ranged binary `blob.get`,
    deduped `list`, per-shard `sweep`).
  - `haraka` (`store-service.ts`): wired `pack` shards for `driver=sqlite`, `blob=pack`, `processes.count > 0`, keeping
    `count = 0` and `fs`/`s3`/`memory` unchanged.
  - Tests: `packages/storage/store/test/sharded-blobs.test.ts`, `packages/storage/store-sqlite/test/pack-shards.test.ts`,
    sharded-pack kill -9 crash kit in `packages/storage/blob-pack/test/store-crash.test.ts`, multi-worker test in
    `packages/kernel/haraka/test/store-service.test.ts`, and `workers-linux.test.ts`.

## Next

- **Lever 2:** Collapse local-delivery RPCs (`appendRaw`) and cache per-account delivery metadata (mailboxes, active
  Sieve script, JMAP vacation) invalidated via `ChangeBeacon`.
- **Lever 3:** Shard FTS5 indexing across store shards / cores and measure the full Linux matrix (`accounts=1,8`,
  `nodes=1,4,8,16`, `store-processes=4,8,16`, `fsync=true|false`).

## Re-run

```sh
node --test packages/storage/store/test/sharded-blobs.test.ts packages/storage/store-sqlite/test/pack-shards.test.ts packages/kernel/haraka/test/store-service.test.ts
node --test packages/storage/blob-pack/test/store-crash.test.ts packages/kernel/haraka/test/workers-linux.test.ts
npm run ci
```
