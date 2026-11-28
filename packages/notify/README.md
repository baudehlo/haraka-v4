# @haraka/notify

`Notifier` drivers. Beacons only ("account X changed up to MODSEQ m"); subscribers pull details with `changesSince`.

| Driver | Use |
| --- | --- |
| `createInProcessNotifier()` | single process (re-exported from `@haraka/store`) |
| `createIpcNotifierHub({ socketPath })` + `createIpcNotifier({ socketPath })` | one node: the supervisor runs the hub, each process a client |
| `createRedisNotifier({ url })` | a cluster: Redis or Valkey pub/sub, one channel per account |

- IPC wire format: newline-delimited JSON over a unix socket; `modseq` is a decimal string. Clients subscribe per
  account, so the hub forwards only relevant beacons; clients filter by `MailboxSet` with `beaconMatches`.
- Redis: a built-in RESP2 client over `node:net`, one connection for PUBLISH and one for SUBSCRIBE. `rediss://` (TLS)
  is not supported.
- Both reconnect with exponential backoff and resubscribe. `publish` never throws; while disconnected, frames wait in a
  bounded queue (`queueLimit`, default 10 000, oldest dropped).

## Resync beacons

When the hub or Redis confirms an account's subscription (on the first subscription of that account in a process,
and again after every reconnect) each listener of that account gets a resync beacon:
`{ account, mailbox: null, modseq: 0n, types: [] }` (`isResyncBeacon`). Beacons may have been missed before it, so
the listener must pull `changesSince` from its last known MODSEQ.

A frame written into a connection just before it breaks is lost. When the subscriber's connection broke too, its
resync covers it; a publisher-only break (the hub or Redis stays up) can lose that one beacon.
