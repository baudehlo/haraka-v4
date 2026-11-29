# s-blobpack: requests for files outside my edit scope

1. **s-server (store composition):** for `store.ini` `[main] blob = pack`, build the blob store with
   `createPackBlobStore(packOptions(cfg.pack, dataDir))` from `@haraka/blob-pack`, with the `[pack]` section validated
   by `packConfigShape`. Every protocol process may open the same directory. Run `sweep` from one process (as for
   blob-fs); compaction then runs in that process in the background. `close()` on shutdown.
2. **s-server (CLI):** `haraka blob verify|repair|rebuild <dir>` can call `packCli(argv)` (`@haraka/blob-pack`);
   `repair`/`rebuild` need the server stopped.
3. **root package.json scripts:** `"bench:blob": "node conformance/blob/pack-bench.ts"` and
   `"conformance:blob-crash": "CRASH_ITERATIONS=300 node --test packages/blob-pack/test/crash.test.ts packages/blob-pack/test/store-crash.test.ts"`.
4. **coverage.config.json:** add `packages/blob-pack/src/**` to `full` once the remaining branches (races between
   two processes) have tests; today it is at 100% lines, ~98.5% branches.
5. **store.ini default (t2-store/s-server):** keep `blob = fs` (decision P6).
