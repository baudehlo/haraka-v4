# `@haraka/ban`

Auto-ban on auth failures (07 §4.3 `ban/`): per IP (IPv6 per /64) and per account, counted in a shared
KeyValueStore so every process using one Redis/Valkey sees the same counts and bans.

Sources: RFC 4291 §2.5.5.2 (IPv4-mapped IPv6), RFC 5952 (IPv6 text form), RFC 6177 (a /64 is the smallest end-site
assignment), the Redis protocol spec (RESP2) and command docs (`EVAL`, `INCRBY`, `EXPIRE`, `TTL`, `SET EX`). Valkey
(BSD-3-Clause) runs only as a test container. `src/resp.ts` is a trimmed copy of `@haraka/notify`'s parser (same repo,
MIT).

## What was built

| File | What |
| --- | --- |
| `src/service.ts` | `createBanService({ kv, log, clock?, config? })`, `banServiceRef` (`ban.service`), `BanService` |
| `src/config.ts` | `banConfigShape` (`ban.ini`), `banConfigSchema`, `banConfigDefaults` |
| `src/memory-kv.ts` | `createMemoryKv(clock?, sweepMs?)`: one-process KeyValueStore with TTLs |
| `src/redis-kv.ts` | `createRedisKv({ url \| host/port, username?, password?, db?, log })`: RESP2 over `node:net` |
| `src/address.ts` | address/CIDR parsing, IPv4-mapped → IPv4, the /64 ban key, CIDR matching |

### `ban.ini`

```ini
[main]
enabled = true
ip_window = 10m         ; failures from one IP (IPv6: one /64) counted over this window
ip_threshold = 10
ban_duration = 15m      ; first ban; doubles per repeat offence within repeat_window
max_ban = 24h
repeat_window = 24h
account_window = 1h
account_threshold = 30
account_lock = 15m
allowlist = 127.0.0.0/8, ::1   ; never counted or banned; replaces the default when set
key_prefix = ban:
```

### Keys (all under `key_prefix`)

| Key | Value | TTL |
| --- | --- | --- |
| `fail:ip:<key>` | failure count | `ip_window`, from the first failure |
| `fail:user:<user>` | failure count | `account_window`, from the first failure |
| `ip:<key>` | `{ target, until, reason }` | the ban |
| `offences:<key>` | bans in the repeat window | `repeat_window`, from the latest ban |
| `lock:<user>` | `{ target, until, reason }` | `account_lock` |
| `ranges` | JSON list of range bans | the longest entry |
| `index` | JSON list of address bans, for `list()` | the longest entry |

`<key>` is the IPv4 address or the IPv6 /64 (`2001:db8:0:1::/64`); `<user>` is the username lower-cased.

## How listeners and auth use it

- At connect: `const { banned, until, reason } = await ban.isBanned(remoteIp, ctx.signal)`; if banned, refuse (SMTP
  `421`/`554`, IMAP `* BYE`). Pass the phase signal: an abort propagates; any other KV error fails open.
- SASL (`@haraka/auth`): the service is an `AuthThrottle` structurally (`test/service.test.ts` assigns it to one).
  `check(ip, username)` before verifying, `record(failure)` after a failure, `success(event)` after a success.
  `record` and `success` return promises that never reject, so callers need not await them.
- An empty or unparsable ip (an HTTP request without client info, a unix socket) is never banned and its IP is not
  counted; its account is still counted and locked.
- Admin: `ban('192.0.2.0/24', ms, reason)`, `unban(target)`, `list()`.
- Wire it with `createBanService({ kv: services.get(kvServiceRef), log, config: cfg })` and provide it under
  `banServiceRef`. The logger must already carry a scope or connection id: the service adds none.

## Decisions

| Decision | Why | Alternative | How to change |
| --- | --- | --- | --- |
| Ban at the INCR that returns exactly the threshold, then delete the counter | One process bans, once, however many record the same failure concurrently; the next count starts at 1 | `>=` threshold: concurrent failures would each ban and each count an offence | `record()` in `service.ts` |
| Count and ban IPv6 by /64 | One end site holds a /64 (RFC 6177); per-address counting lets it rotate | /56 or /48 | `banKey()` in `address.ts` |
| IPv4-mapped IPv6 is IPv4 | A dual-stack listener sees `::ffff:192.0.2.1` for the same client | none sensible | `parseAddress()` |
| Reads fail open (logged at warn) | A KV outage must not stop mail; the cost is unthrottled auth while the KV is down | fail closed; or a config switch | `failOpen()` in `service.ts` |
| Repeat offences: `offences:<key>` rewritten on each ban with a `repeat_window` TTL | A sliding 24 h memory; a plain INCR's TTL would count from the first ban only | INCR with TTL | `autoBan()` |
| `unban` also forgets the address's failures and offences | An admin unban is a pardon: the next ban is a first one | keep them | `unban()` |
| Range bans in one `ranges` key, read on every `isBanned` | A range cannot be found by exact key; ranges are admin actions, rare and small | a local cache refreshed every few seconds | `isBanned()` |
| A single address, IPv4 /32, or IPv6 prefix ≥ /64 is an address ban (per-key); anything wider is a range | IPv6 bans are per /64 anyway | — | `isSingleKey()` |
| `ban()` refuses an allowlisted address (`BAN_TARGET`) | The allowlist wins in `isBanned`, so the ban would never apply | store it anyway | `ban()` |
| Incr with TTL is one `EVAL` (`INCRBY`, then `EXPIRE` only when `TTL` is -1) | Atomic, and sets the TTL only on a new key (or one that lost it) | `MULTI`/`EXEC` with `SET NX EX` + `INCRBY` | `INCR_TTL` in `redis-kv.ts` |
| Redis KV: commands fail at once while disconnected between retries; they wait only during a connect/handshake | A caller at connect time never waits on an absent server | queue until reconnect | `command()` in `redis-kv.ts` |
| No command timeout in the Redis KV | Callers pass the phase signal; a hung command is aborted by it | a per-command timeout | `command()` |
| TTLs follow the clock's wall time; TTLs in seconds are rounded up | Same as Redis; `until` in the entry is exact to the ms, and reads check it | — | — |

## Re-run

```sh
node --test --experimental-test-coverage --test-coverage-include='packages/ban/src/**' packages/ban/test/*.test.ts
node --test packages/ban/test/redis-kv.test.ts   # starts haraka-v4-s-auth-valkey-<random> on 127.0.0.1:243xx
```

The Valkey test needs Docker and the `valkey/valkey:latest` image; it removes its container in `after()`.
Coverage at handoff: 100% lines, branches and functions for `packages/ban/src`.

## Gaps

- `list()` is best-effort for address bans: `index` is a read-modify-write of one JSON key, so two processes banning
  at the same moment can drop one entry from it (the ban itself still holds), and it keeps at most 10 000 entries. The
  `ranges` key has the same race, and there it decides the ban; admin range bans from two places at once can lose one.
- Account locks are not listed and cannot be lifted early (no `unlock`); they expire after `account_lock`.
- A failure recorded while the IP is already banned still counts, so a client that keeps failing during a ban (a
  listener that does not consult `isBanned`) earns a doubled ban.
- No metrics yet (bans, locks, KV errors).
- A KV outage logs one warning per lookup; there is no rate limit on that line.
- `resp.ts` duplicates `@haraka/notify`'s parser; a shared RESP module would belong in a common package.
- Redis Cluster and Sentinel are not supported; one endpoint only. No TLS (`rediss://`).
