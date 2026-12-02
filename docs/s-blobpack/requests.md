# s-blobpack: requests for files outside my edit scope

1. **s-server (`packages/kernel/haraka/src/store-service.ts`), for `blob = pack`:**
   ```ts
   import { createPackBlobStore, packConfigShape, packOptions } from '@haraka/blob-pack'
   // storeSchema: add  pack: packConfigShape,
   const blobs =
     cfg.main.blob === 'memory' ? createMemoryBlobStore()
     : cfg.main.blob === 'pack' ? await createPackBlobStore(packOptions(cfg.pack, base))
     : await createFsBlobStore({ dir: dir(cfg.fs.dir) })
   // drain: also `await blobs.close()` (pack finishes its batch and seals its segment)
   ```
   plus `"@haraka/blob-pack": "*"` in packages/kernel/haraka/package.json. Every protocol process may open the same
   directory. Run `sweep` from one process (as for blob-fs); compaction then runs in that process in the background.
   With `[sqlite] fullfsync = true`, store-sqlite now shares one drive-cache flush per round (DECISIONS S1): that is
   the setting to measure and to recommend on macOS.
2. **s-server (CLI):** `haraka blob verify|repair|rebuild <dir>` can call `packCli(argv)` (`@haraka/blob-pack`);
   `repair`/`rebuild` need the server stopped.
3. **root package.json scripts:** `"bench:blob": "node conformance/blob/pack-bench.ts"` and
   `"conformance:blob-crash": "CRASH_ITERATIONS=300 node --test packages/storage/blob-pack/test/crash.test.ts packages/storage/blob-pack/test/store-crash.test.ts"`.
4. **coverage.config.json:** add `packages/storage/blob-pack/src/**` to `full` once the remaining branches (races between
   two processes) have tests; today it is at 100% lines, ~98.5% branches.
5. **store.ini default (t2-store/s-server):** keep `blob = fs` (decision P6).
