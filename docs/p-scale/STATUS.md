# p-scale status

## Done

- **Lever 1 (Per-store-process `blob-pack` shards, committed `9e9ccfb6`):**
  - Exclusive `<pack.dir>/shard-<i>/` per store process, binary-framed RPC, cross-shard copy on `append`/`replace`,
    sharded kill -9 crash test.
- **Lever 2 (Collapsed local-delivery RPCs + per-account metadata caches):**
  - `@haraka/store` & `@haraka/store-sqlite`: combined binary `appendRaw` RPC writing to the local pack shard,
    indexing concurrently with commit, assigning `threadId`, and appending in one group-commit round (with clean
    fallback for non-sharded/memory/postgres/s3 stores).
  - `@haraka/deliver`: per-account open-store + mailbox-list cache invalidated immediately on mailbox `ChangeBeacon`s,
    lazy `LocalDelivery.index`, single-RPC `appendRaw` fast path, `close()` wired into `deliver-service` `drain()`.
  - `@haraka/sieve`: per-account active script (when metadata-backed) + JMAP `VacationResponse` cache invalidated
    immediately on `metadata` `ChangeBeacon`s, in-memory `fromDate`/`toDate` evaluation, `close()` cleanup.
  - `haraka` (`store-service.ts`): skips `onEvent` `mailboxes()` lookup when no store observe hook is registered.
  - Tests: `packages/storage/store-sqlite/test/append-raw.test.ts`, `packages/services/deliver/test/cache.test.ts`,
    `packages/protocols/sieve/test/cache.test.ts`.

## Next

- **Lever 3:** Shard FTS5 indexing across store shards / cores and measure the full Linux matrix (`accounts=1,8`,
  `nodes=1,4,8,16`, `store-processes=4,8,16`, `fsync=true|false`).

## Re-run

```sh
node --test packages/storage/store-sqlite/test/append-raw.test.ts packages/services/deliver/test/cache.test.ts packages/protocols/sieve/test/cache.test.ts
node --test packages/storage/blob-pack/test/store-crash.test.ts packages/kernel/haraka/test/workers-linux.test.ts
npm run ci
```
