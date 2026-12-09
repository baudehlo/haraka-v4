# @haraka/shaping-cluster

Outbound traffic shaping state shared by several Haraka hosts. It implements `@haraka/outbound`'s `ShapingBackend` on
PostgreSQL or YugabyteDB, or on Redis or Valkey, so an automated backoff one host triggers (a provider answering
`421 4.7.28`) slows every host of the cluster. The server uses it when `outbound.ini [shaping] backend = postgres` or
`redis`.

## What it does

- Each host's coordinator (the supervisor with `smtp.ini nodes > 0`, else the process itself) reports rule matches
  into the store and reads the live overrides from it; its workers get them over IPC as before.
- Matches are counted per rule, source and site in the rule's window across all hosts. When a rule fires, the override
  is written with the same escalation as the in-memory coordinator (a repeat while the last is live doubles its
  duration, up to 8 times); two hosts firing the same rule together count as two firings.
- `suspend_source` (source quarantine) counts a source's matches at every site together and suspends it everywhere.
- Overrides are read every `pollMs` (1 s): the store holds a handful of them. An override is deleted one duration
  after it ended (until then a repeat escalates).
- A host that cannot reach the store keeps its last overrides until they end, and logs and drops its reports.
- Warm-up counts (`warmup` of a source) are not shared: each process counts its own sends.

### Postgres and YugabyteDB

- Tables `hits` (one row per match) and `overrides` in `schema`, created at the first start (also after a failed
  one). Counting is approximate: two hosts reporting at the same moment may each miss the other's uncommitted match,
  so a rule can fire one match late. Firing takes a row lock on the override.
- No `LISTEN`/`NOTIFY`, which serialises notifying commits and is missing from YugabyteDB.

### Redis and Valkey

- Keys under `prefix`: a sorted set of match times per rule, source and site (`<prefix>hits:<id>`, expiring one
  window after its last match) and one hash of the overrides (`<prefix>overrides`). A Lua script counts each match,
  so counting is exact; an override is written by compare-and-swap.
- Commands go through `@haraka/redis`'s `createRedisClient`: one connection, made again on the first command after
  it drops. One endpoint only: no Redis Cluster, Sentinel or TLS (`rediss://` is refused). Needs `EVAL` (Redis 2.6+,
  any Valkey); a Redis ACL user needs `+eval +hgetall +zadd +zremrangebyscore +zcard +pexpire +del +hget +hset +hdel`.

## Public API

- `createPostgresShapingBackend(options)` → `PostgresShapingBackend`; options `url`, `pool` (`pg.Pool` settings),
  `schema` (`haraka_shaping`).
- `createRedisShapingBackend(options)` → `RedisShapingBackend`; options `url` (`redis://[user:pass@]host[:port][/db]`)
  or `host`, `port`, `username`, `password`, `db`; `prefix` (`haraka:shaping:`).
- Both are a `ClusterShapingBackend` (a `ShapingBackend`, with `ready` and `ended`) and take `pollMs` (1000), `now`,
  `log`. `ClusterShapingBackend` takes any `ShapingStore`.

## Configuration

`outbound.ini [shaping]`: `backend = postgres` or `redis`, `url`, `schema` (postgres), `prefix` (redis), `poll` (see
`@haraka/outbound`). The Postgres role needs `CREATE` on the database for the first start (it creates the schema and
tables).

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/outbound` (the `ShapingBackend` types and the coordinator's rules),
  `@haraka/redis`, `pg`.
- Used by: `haraka` (`outbound.ini [shaping] backend = postgres` or `redis`).

## Tests

```sh
node --test packages/services/shaping-cluster/test/*.test.ts     # postgres:17 and valkey/valkey in Docker
```

`shapingStoreConformance` (`conformance/outbound/shaping-kit.ts`) runs against both stores: hosts counting together,
escalation and expiry, concurrent firings, the window, quarantine, a second OS process, separate clusters, dropped
connections and an unreachable server. Postgres adds a refused report and tables made after a failed start; Redis
adds key expiry and a compare-and-swap that keeps losing.
