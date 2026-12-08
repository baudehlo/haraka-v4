# @haraka/shaping-cluster

Outbound traffic shaping state shared by several Haraka hosts. It implements `@haraka/outbound`'s `ShapingBackend` on
PostgreSQL or YugabyteDB, so an automated backoff one host triggers (a provider answering `421 4.7.28`) slows every
host of the cluster. The server uses it when `outbound.ini [shaping] backend = postgres`.

## What it does

- Each host's coordinator (the supervisor with `smtp.ini nodes > 0`, else the process itself) reports rule matches
  into `hits` and reads the live overrides from `overrides`; its workers get them over IPC as before.
- Matches are counted per rule, source and site in the rule's window across all hosts. Counting is approximate: two
  hosts reporting at the same moment may each miss the other's uncommitted match, so a rule can fire one match late.
- When a rule fires, the override is written with the same escalation as the in-memory coordinator (a repeat while
  the last is live doubles its duration, up to 8 times), under a row lock so two hosts firing together count once.
- Overrides are read every `pollMs` (1 s): the table holds a handful of rows. No `LISTEN`/`NOTIFY`, which serialises
  notifying commits and is missing from YugabyteDB.
- An operator's override (the admin API) is written as a row and read back at once; ending one deletes its row. A
  failed write is logged and refused to the operator.
- A host that cannot reach the database keeps its last overrides until they end, logs and drops its reports, and
  creates the tables once the database answers.

## Public API

- `createPostgresShapingBackend(options)` → `PostgresShapingBackend` (a `ShapingBackend`, with `ready` and `ended`);
  options `url`, `pool` (`pg.Pool` settings), `schema` (`haraka_shaping`), `pollMs` (1000), `now`, `log`.

## Configuration

`outbound.ini [shaping]`: `backend = postgres`, `url`, `schema`, `poll` (see `@haraka/outbound`). The role needs
`CREATE` on the database for the first start (it creates the schema and tables).

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/outbound` (the `ShapingBackend` types and the coordinator's rules), `pg`.
- Used by: `haraka` (`outbound.ini [shaping] backend = postgres`).

## Tests

```sh
node --test packages/services/shaping-cluster/test/*.test.ts     # postgres:17 in Docker
```

Two backends on one schema (two hosts), a second OS process reporting, escalation and expiry, the window, an
unreachable database, dropped connections, and tables made after a failed start.
