# s-packperf requests

1. s-server (`packages/kernel/haraka/src/store-service.ts`): when `blob = pack` and store-sqlite runs store processes, pass
   `sync: (file) => storeClient.syncFile(file)` to `createPackBlobStore` (DECISIONS K1). In-process store-sqlite:
   `sync: (file) => driver.syncFile(file)`.
2. conformance/ (s-blobpack's): I added `--sync-via-store` to `conformance/blob/pack-bench.ts` and a `syncViaStore`
   option to `conformance/blob/sqlite-pack-process-target.ts`; both default off.
