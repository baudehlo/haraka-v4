# t2-store: requests for shared root files

## coverage.config.json

The gate picks the new packages up without config: `include` is `packages/*/src/**/*.ts` and every `packages/<name>` is
its own group at the 95/95/95 threshold. The 100% list needs these entries (each driver's core):

```jsonc
"full": [
  // existing entries, then:
  "packages/storage/store-sqlite/src/{driver,tables,group-commit,schema,codec}.ts",
  "packages/storage/blob-fs/src/**",
  "packages/storage/store-postgres/src/**",
  "packages/storage/notify/src/**",
  "packages/storage/blob-s3/src/**"
]
```

`packages/storage/store/src/**` is already on the list and is at 100%. All of these globs are at 100% at the final commit;
store-sqlite's rpc/process/supervisor stay off the list (two socket `error` handlers are not exercised).

## CHANGELOG.md

- `feat(store): AccountStore over pluggable drivers`
- `feat(store): in-memory driver and conformance kit`
- `feat(store-sqlite): store processes, group commit`
- `feat(store-postgres): Postgres mail store driver`
- `feat(blob-fs, blob-s3): content-addressed blobs`
- `feat(notify): IPC, Redis and LISTEN/NOTIFY beacons`

## CI

`npm run ci` now needs Docker for the blob-s3 (adobe/s3mock), notify (valkey/valkey) and store-postgres (postgres:17)
tests; each test starts and removes its own container on a random 127.0.0.1 port. GitHub's ubuntu runners have Docker.

## package.json (root)

No change needed. Optional convenience scripts:

```jsonc
"conformance:store-crash": "CRASH_ITERATIONS=300 node --test packages/storage/store-sqlite/test/crash.test.ts",
"bench:store": "node conformance/store/sqlite-bench.ts"
```

## Licences

`pg` (MIT) brings `pg-int8` and `split2` (ISC) at runtime; the record is updated. AGENTS.md says MIT only for anything
imported: decision for Matt (STATUS.md).
