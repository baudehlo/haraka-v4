# @haraka/notify

`Notifier` drivers for `@haraka/store`. Beacons only ("account X changed up to MODSEQ m"); subscribers pull details
with `changesSince`. IMAP and JMAP sessions subscribe through `AccountStore.watch`. The
server's `store` service selects `in-process` or `postgres` (store-postgres's LISTEN/NOTIFY notifier); the IPC and
Redis drivers here are for embedders and multi-process setups; with `smtp.ini nodes > 0` the server's supervisor runs
the IPC hub and each worker's `in-process` notifier is an IPC client.

## What it does

| Driver | Use |
| --- | --- |
| `createInProcessNotifier()` | single process (re-exported from `@haraka/store`) |
| `createIpcNotifierHub({ socketPath })` + `createIpcNotifier({ socketPath })` | one node: one process runs the hub, each process a client |
| `createRedisNotifier({ url })` | a cluster: Redis or Valkey pub/sub, one channel per account |

- IPC wire format: newline-delimited JSON over a unix socket; `modseq` is a decimal string. Clients subscribe per
  account, so the hub forwards only relevant beacons; clients filter by `MailboxSet` with `beaconMatches`.
- Redis: a built-in RESP2 client over `node:net`, one connection for PUBLISH and one for SUBSCRIBE. `rediss://` (TLS)
  is not supported.
- Both reconnect with exponential backoff and resubscribe. `publish` never throws; while disconnected, frames wait in a
  bounded queue (`queueLimit`, default 10 000, oldest dropped).

### Resync beacons

When the hub or Redis confirms an account's subscription (on the first subscription of that account in a process,
and again after every reconnect) each listener of that account gets a resync beacon:
`{ account, mailbox: null, modseq: 0n, types: [] }` (`isResyncBeacon`). Beacons may have been missed before it, so
the listener must pull `changesSince` from its last known MODSEQ.

A frame written into a connection just before it breaks is lost. When the subscriber's connection broke too, its
resync covers it; a publisher-only break (the hub or Redis stays up) can lose that one beacon.

## Public API

- `createInProcessNotifier()` (re-exported from `@haraka/store`).
- `createIpcNotifierHub({ socketPath })` → `IpcNotifierHub`; a live socket path is refused, a stale one replaced.
- `createIpcNotifier({ socketPath, queueLimit?, minDelayMs?, maxDelayMs? })`.
- `createRedisNotifier({ url | host, port, username?, password?, channelPrefix?, queueLimit?, onError?, minDelayMs?,
  maxDelayMs? })`; channel = `channelPrefix` (default `haraka:beacon:`) + account id; `redisEndpoint(opts)`.
- `resyncBeacon`, `isResyncBeacon` (re-exported from `@haraka/store`).
- Reconnect backoff (`RetryOptions`): `minDelayMs` 50, doubling to `maxDelayMs` 5000, with jitter.

## Configuration

None read by the package. `store.ini [main] notifier` does not select `redis` or `ipc` (docs/x-wiring/DECISIONS.md
W15); a plugin can register them through `storeDriversExtensionPoint`.

## Standards

- Redis RESP2 (PUBLISH, SUBSCRIBE, AUTH); works with Valkey.

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/store`.
- Used by: no workspace package.

## Tests

```sh
node --test 'packages/storage/notify/test/**/*.test.ts'   # Redis tests start and remove a valkey/valkey container (Docker)
node --test test/conformance/notifier-kit.test.ts
```

`notifierConformance` (`conformance/store/notifier-kit.ts`) runs against the in-process, IPC and Redis drivers.

## Limits and gaps

- No backpressure on slow hub clients.
- No `rediss://` (TLS), Redis Cluster or Sentinel.
- The drivers do not log; Redis errors go to `onError`.
- `redis` and `ipc` are not built-in `store.ini` choices.

Details: [docs/t2-store/wp5d.md](../../../docs/t2-store/wp5d.md).
