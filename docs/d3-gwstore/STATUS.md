# d3-gwstore STATUS

Branch `d3-gwstore`. Owns the groupware parts of `packages/storage/store/src` (`groupware/`), `packages/storage/store-sqlite`
(`groupware-tables.ts`, schema v3, the `gw.*` RPC), `packages/storage/store-postgres` (`groupware.ts`, schema v2) and the
groupware kit in `conformance/store/groupware-*.ts`.

## Done

- `GroupwareService`/`GroupwareStore` on memory, SQLite (in-process and behind store processes) and Postgres, one
  engine for all (G1): collections with the D22 defaults, byte-exact objects (D24), ETags (D5), If-Match /
  If-None-Match / If-Schedule-Tag-Match, Schedule-Tag (D10), the UID rule (D11, `UidConflictError`), limits, quota
  (D28), one token per account (D3), `changesSince` with tombstones, paging, expiry and trimming (D25), the instance
  index and index-only queries (D12, D27), beacons on the notifier, verify.
- Conformance kit `groupwareTests` (23 scenarios), run by memory, SQLite, SQLite store processes and Postgres.
- Crash loop `groupwareCrashTest`: kill -9 under concurrent PUT/DELETE; 10 iterations each on SQLite in-process
  (~6,000 acknowledged writes), a store process (~4,000) and Postgres (~250), no failures.

## Gaps

- No automatic tombstone trimming (G18) and no rolling re-index of rows whose window has passed (d0 gap).
- The mail-side quota readers do not yet add groupware bytes (requests.md).
- `deleteCollection` of a very large collection is one commit and one engine step: past the 5 ms step budget at
  tens of thousands of objects.
- A query step reads whole rows (bytes included) to check the index; fine at calendar sizes, wasteful at 10 MiB.

## Re-run

```sh
node --test packages/storage/store/test/groupware-*.test.ts
node --test packages/storage/store-sqlite/test/groupware.test.ts packages/storage/store-sqlite/test/groupware-crash.test.ts
node --test packages/storage/store-postgres/test/groupware.test.ts packages/storage/store-postgres/test/groupware-crash.test.ts  # docker postgres:17
CRASH_ITERATIONS=100 node --test packages/storage/store-sqlite/test/groupware-crash.test.ts
npm run ci
```
