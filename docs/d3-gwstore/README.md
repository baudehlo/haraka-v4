# WP-D3: the groupware store

The `GroupwareService`/`GroupwareStore` contract of [d0-dav](../d0-dav/README.md) on the memory, SQLite and Postgres
drivers. Decisions: [DECISIONS.md](DECISIONS.md); state and re-run commands: [STATUS.md](STATUS.md); requests to
other owners: [requests.md](requests.md).

## Layout

| Where | What |
| --- | --- |
| `packages/storage/store/src/groupware/engine.ts` | `GroupwareEngine`: every rule (preconditions, Schedule-Tag, UID rule, limits, quota, tokens, tombstones, `changesSince`, verify) as generator steps over table calls |
| `packages/storage/store/src/groupware/steps.ts` | `tables` (the step-side table proxy), `runSync`, `runAsync` |
| `packages/storage/store/src/groupware/match.ts` | the index-only query test (`matchObject`, `timeRangeMatch`, `alarmMatch`) |
| `packages/storage/store/src/groupware/memory-tables.ts` | `MemoryGroupwareTables` (undo journal) |
| `packages/storage/store/src/groupware/driver.ts` | `GroupwareDriver`, `GroupwareAccountDriver`, `engineGroupwareDriver`, `createMemoryGroupwareDriver`, `groupwareError` |
| `packages/storage/store/src/groupware/service.ts` | `createGroupwareService`: limits, quota, beacons after commit, verify, `trimTombstones` |
| `packages/storage/store-sqlite/src/groupware-tables.ts` | `SqliteGroupwareTables` (schema v3, in the account's file); `SqliteDriver.groupware`; `StoreClient.groupware` over the store-process RPC (`gw.*`) |
| `packages/storage/store-postgres/src/groupware.ts` | `PostgresGroupwareTables` (schema v2), `PostgresDriver.groupware` |
| `conformance/store/groupware-*.ts` | the kit (`groupwareTests`), its harnesses, the fixture codec/expander, the crash loop (`groupwareCrashTest`) |

## Composing it (s-server)

```ts
const groupware = createGroupwareService({
  driver: storeDriver.groupware, // SqliteDriver, StoreClient or PostgresDriver
  notifier: groupwareNotifier, // its own instance or channel
  ensureAccount: (a, s) => storeService.ensureAccount(a, s),
  storageQuota: async (a) => /* directory STORAGE limit minus mail usage, or null */,
  limits: { maxResourceSize, maxCollections, maxObjectsPerCollection }, // dav.ini [limits]
  defaults: { calendarName, addressBookName, timeZone }, // dav.ini [calendar]/[addressbook]
  parse: (kind, bytes, name, window) => /* D1's GroupwareParser.parseObject */,
})
services.provide(groupwareServiceRef, groupware)
```

## Sources (clean-room)

RFC 4791, 6352, 6578, 6638, 4918, 9110 and the d0-dav decisions. No server source code was read.
