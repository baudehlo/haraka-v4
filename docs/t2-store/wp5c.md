# WP5c: @haraka/store-postgres

PostgreSQL `MailStoreDriver` and LISTEN/NOTIFY `Notifier` for `@haraka/store` (08 §6.1, §6.2, §6.4, §10).

## What was built

- `createPostgresDriver({ connectionString | pool, schema?, pageSize?, retries?, now?, newId? })` (`src/driver.ts`):
  StoreEngine's semantics in SQL over `pg` (node-postgres). One `pg.Pool` per driver; tables live in `schema`
  (default `haraka_store`, set as `search_path`); `AccountDriver.close` is a no-op, `MailStoreDriver.close` ends the
  pool.
- Writers: one READ COMMITTED transaction per call. Lock order: the mailbox rows the call touches
  (`SELECT … FOR UPDATE`; COPY/MOVE lock both in one statement `ORDER BY id`; RENAME locks the subtree), then the
  account row through `UPDATE accounts SET modseq = modseq + 1 … RETURNING modseq`. The account row lock is held to
  COMMIT, so MODSEQ order is commit order: a CONDSTORE reader never sees a lower MODSEQ appear after a higher one.
  Writes within one account are serial from that UPDATE to COMMIT; different accounts run in parallel. CREATE and
  RENAME share-lock existing parents, so a concurrent DELETE cannot leave an orphan. 40001/40P01 are retried
  (`retries`, default 5, jittered backoff).
- Readers: one statement, or one REPEATABLE READ READ ONLY snapshot (`changesSince`, `vanished`, `verify`). Paged reads
  use keyset paging on UID, `pageSize` rows per statement; `signal` is checked before every statement and page.
- Errors (`src/sql.ts`): `23505` on `mailboxes_aid_name_key` → `STORE_EXISTS`, other class 23 → `STORE_INVARIANT`,
  `42P01`/`3F000`/`42703` → `STORE_SCHEMA`, class 22 → `STORE_CANNOT`, classes 08/53/57, `55P03`, an exhausted
  40001/40P01, a Node socket error, a lost connection or a pool connect timeout → `STORE_UNAVAILABLE`
  (`temporary: true`); any other database error → `STORE_UNAVAILABLE` (`temporary: false`). A non-pg error (for example
  using a closed driver) passes through unchanged.
- Schema (`src/schema.ts`): `MIGRATIONS` (v1 = `SCHEMA_V1`), `SCHEMA_VERSION`, `schema_version` table.
  `migrate()` takes `pg_advisory_xact_lock(hashtextextended('haraka-store:<schema>'))`, creates the schema, applies the
  missing migrations in one transaction, returns `{ from, to }`; refuses a newer schema with `STORE_SCHEMA`. The v1 DDL
  is frozen in `packages/store-postgres/test/fixtures/schema-v1.sql`; `conformance/store/postgres.ts` `writeV1` writes
  `UPGRADE_DATASET` with it.
- Tables: `accounts` (MODSEQ, UIDVALIDITY, trim and mailbox counters, quota), `mailboxes`, `messages` (index as
  `jsonb`, flags as `text[]` plus `flags_lower` = JS `toLowerCase()` for case-insensitive matching), `changes`
  (append-only, ordered by `(modseq, seq)`, one entry per Change as `jsonb`), `subscriptions`, `acl` (insertion order
  kept by `seq`), `metadata` (mailbox 0 = server entries).
- jsonb cannot hold NUL or lone surrogates; such strings (and strings starting with U+E000) are stored as U+E000 + the
  UTF-16 units in hex and decoded by the jsonb type parser.
- Query (`src/query.ts`): `capabilities.queryKeys` = all, uid, flag, size, date, age, modseq, emailId, threadId, compiled
  to SQL with `matchesQuery` semantics. `text` and `header` are not declared, so AccountStore evaluates them store-side.
  `AccountDriver.query` still answers any query: a subtree that cannot be exact becomes a SQL superset and
  `matchesQuery` decides in JS; a query with `semantic` gets no prefilter (it must throw on the same rows as the engine).
  `sort` reads `index->'sort'` and uses `sortRows`.
- `verify()`: StoreEngine's checks, plus `changelog-trim` (an entry below the trim point), `flags-lower`,
  `metadata-orphan` and `schema-version`.
- `createPostgresNotifier({ connectionString | client, channel?, reconnectMs? })` (`src/notifier.ts`): `publish` =
  `pg_notify(channel, JSON)` with MODSEQ as a decimal string, on a 2-connection pool. The first subscribe opens one
  LISTEN connection and fans out with `beaconMatches`. It reconnects with backoff and LISTENs again.
  **Resync rule:** NOTIFYs sent while the connection is not listening are lost. So each time it starts listening (first
  connect and every reconnect), every subscriber gets one beacon `{ mailbox: null, modseq: RESYNC_MODSEQ (2^63-1),
  types: [] }`, and must pull `changesSince` from its own last MODSEQ. This makes delivery at-least-once for the
  subscriber. After `close`, `publish` resolves and does nothing.
- Harness `conformance/store/postgres.ts`: `startPostgres()` (`postgres:17`, container
  `haraka-v4-t2s-pg-<random>`, `127.0.0.1::5432`, data on tmpfs, ready once TCP connects), `lazyPostgres()` (one
  container per test file, started on first use, removed in `after`), `postgresHarness(url)` (durable, a fresh schema
  per instance, memory blobs kept across `restart`, `DROP SCHEMA … CASCADE` on destroy, v1 fixture).
  `conformance/store/postgres-host.ts` is the crash kit's host module (`dataRef` = JSON `{ url, schema, blobDir }`, with
  blob-fs).

## Tests (packages/store-postgres/test)

- `contract.test.ts`: `contractTests`, `backupTests`, `upgradeTests`, `runStoreModel` (30 runs; `MODEL_RUNS`).
- `crash.test.ts`: `storeCrashTest` over the host process (`CRASH_ITERATIONS`, default 10).
- `reference.test.ts`: a scripted session (about 90 calls, including every error case) run on the in-memory driver and on
  store-postgres with the same clock and id source and pageSize 2. After each phase it compares every read field by
  field: mailboxes, status, uids, meta, changedUids, vanished (also after trims, with knownUids), 22 queries, sort, ACL,
  metadata, quota, changesSince with paging, blobs, verify.
- `concurrency.test.ts`: 3 drivers × 8 lanes plus 2 OS processes × 3 lanes, all on one account with 3 mailboxes, doing
  random append/STORE/COPY/MOVE/EXPUNGE. It checks that MODSEQs are unique, that UIDs per mailbox rise in MODSEQ order
  and in change-log order, that every returned MODSEQ is in the log, that replaying `changesSince(0)` gives exactly the
  committed `uid → modseq` of every mailbox, and that `verify` is ok.
- `driver.test.ts`: concurrent migrate (5 drivers: one `{0,1}`, four `{1,1}`), a newer schema is refused, an unmigrated
  schema gives `STORE_SCHEMA`. Error cases: unreachable server, pool timeout, a terminated backend during a blocked
  call, an idle connection killed, a real deadlock retried (and with `retries: 0` it gives `STORE_UNAVAILABLE`), a
  CREATE that races a concurrent insert gives `STORE_EXISTS`, plus constraint, NUL text and permission-denied errors.
  Also: the jsonb escape round trip, UID and UIDVALIDITY exhaustion, a deleted account under an open driver, account
  paging, a verify that finds 12 kinds of corruption, aborted signals.
- `notifier.test.ts`: `notifierConformance` (two clients on one channel). Beacons from a second OS process, filtered by
  account and mailbox set, with a MODSEQ above 2^53. Reconnect and resync after `pg_terminate_backend`. Unsubscribe by
  function and by signal. Retry against an unreachable server; close while connecting.

## Numbers (Apple Silicon laptop, Docker Desktop, postgres:17 on tmpfs)

- Coverage (package tests only): `packages/store-postgres/src` 100% lines, 100% branches, 100% functions;
  `conformance/store/postgres*.ts` 98.5% lines (the cleanup branch for a failed container start is untested).
- Concurrency test (40 ops per lane): 1200 calls, about 950–985 commits, about 1500 UIDs in 2.4–4.3 s, 0 deadlocks
  (`pg_stat_database.deadlocks`).
  `CONCURRENCY_OPS=200`: 6000 calls, 4847 commits, 7783 UIDs, 9760 change entries in 9.4 s (about 515 commits/s on one
  account), 0 deadlocks.
- Crash kit, 10 iterations: no failures (mean kill after 100–130 ms).
  `CRASH_ITERATIONS=300`: no failures, mean kill after 115 ms, 3183 appends, 9501 moves and 4624 flag changes
  acknowledged, 3189 messages checked, 127 s.
- Model test: 30 runs in about 10 s.

## Gaps

- Text and header search are evaluated in JS (by AccountStore, or by the driver's prefilter-and-verify path). SQL text
  matching would need JavaScript's case folding (`toLowerCase` with SpecialCasing, final sigma), which no Postgres
  collation gives.
- Date keys in SQL assume internal/sent/save dates in years 0000–9999. Outside that range, JS compares ISO strings with
  a sign and the results can differ.
- Text columns (mailbox names, subscriptions, ACL identifiers, metadata names) cannot hold NUL (gives `STORE_CANNOT`).
  A lone surrogate becomes U+FFFD in pg's UTF-8 encoding. The engine keeps both.
- An aborted signal stops between statements. A statement already running is not cancelled.
- Writes to one account are serialised on the account row (by design, for the MODSEQ = commit order rule).
- The harness keeps blobs in memory across `restart`; blob durability is the blob store's job (the crash kit uses
  blob-fs).
- `npm test` now starts up to 5 short-lived `postgres:17` containers in parallel (one per test file), so Docker must be
  running.

## Requests

1. `coverage.config.json`: add `"packages/store-postgres/src/**"` to `full` (it is at 100%).
2. Licence policy: `pg-int8` (via pg-types) and `split2` (via pgpass) are ISC and are loaded at runtime. AGENTS.md says
   "MIT only for anything imported". Please accept ISC for these two (an exception entry or a policy note), or decide
   otherwise. `licences.record.json` records them.
3. `@haraka/store`: export `metadataName` (and the engine's `toMeta`) so store-postgres stops copying them
   (`driver.ts` keeps copies, marked "as StoreEngine").
4. Notifier interface: the resync signal is a beacon with `types: []` and `modseq: 2^63-1`. An explicit
   `resync: true` field on `ChangeBeacon` (or a separate callback) would be clearer. notifier-kit already treats
   `types: []` as "carries no change".

## Re-run

```sh
npm ci
docker pull postgres:17
node --test packages/store-postgres/test/*.test.ts
CRASH_ITERATIONS=300 node --test packages/store-postgres/test/crash.test.ts
CONCURRENCY_OPS=200 node --test packages/store-postgres/test/concurrency.test.ts
MODEL_RUNS=200 node --test packages/store-postgres/test/contract.test.ts
docker ps -a --filter name=haraka-v4-t2s-pg-   # empty afterwards
npm run ci
```

## Sources read

- PostgreSQL 17 documentation: explicit locking (row locks, advisory locks, deadlocks), transaction isolation,
  NOTIFY/LISTEN, `pg_notify`, JSON types (jsonb limits on `\u0000`), arrays and `unnest`, `string_to_array`, error codes
  (Appendix A), `pg_stat_activity`, `pg_terminate_backend`.
- node-postgres (MIT) documentation and `pg`/`pg-pool` sources for type parsers, pool error events and client
  lifecycle.
- RFC 9051, RFC 7162 (CONDSTORE/QRESYNC, VANISHED supersets, 2^63-1 MODSEQ), RFC 4315, RFC 5464, RFC 4314, RFC 8514.
- This repo: `packages/store` (engine, contract, kits), `packages/store-sqlite` and `conformance/store/sqlite*.ts`
  (layout of the frozen fixture and crash host).
- No AGPL/GPL/LGPL/EUPL server source was opened.
