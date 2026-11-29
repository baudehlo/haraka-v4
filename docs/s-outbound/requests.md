# s-outbound: requests

## For s-server (composition, `packages/haraka`)

- Compose `outboundService()` from `@haraka/outbound` (it reads `outbound.ini`; needs `queueStoreRef` and
  `dnsServiceRef`; uses `kvServiceRef` and `clockServiceRef` when present; provides `tlsReportsServiceRef`).
- Merge `outboundHookTable` (exported from `@haraka/outbound`) into the server's `HookTable<HarakaHooks>`; it covers every
  `OutboundHooks` entry except `pre_send_trans_email`, which is the inbound side's. Its `deliveryContext` sets
  `ctx.delivery` and binds `queue_id`, `trace_id`, the original `txn_id` and `tenant` to hook loggers.
- `queue_outbound` default provider: build each recipient's `Destination` as
  `{ class: 'remote', domain: <rcpt host, lower-case>, transport: 'smtp', relay: null }`; the outbound `[relay]`
  setting and the `route` hook apply at delivery time.
- `HeaderEditor.prepend(name, value)` must write `name: value` (one space). `dkim_sign` passes the DKIM-Signature value
  without its leading space; with `simple` header canonicalization the exact bytes matter.
- `dkimSignPlugin()` is exported for the default plugin set (`dkim_sign` in config/plugins, `dkim_sign.ini`).
- `conformance/outbound/memory-queue.ts` is an in-memory `QueueStore` for tests until the FS store lands; the FS store
  should pass the same scenarios (`packages/outbound/test/memory-queue.test.ts` is a start for a queue conformance kit).

## For fix-wire (`packages/wire`), agreed by the parent

- `WireDriver.connect` target: optional `servername?: string` (SNI and certificate name check; `host` stays the dialled
  address) and `localAddress?: string` (`MxHost.bindIp`). Until then outbound uses `socketDialer`
  (`packages/outbound/src/dial.ts`), a copy of `connect` on the exported `SocketConnection`.

## Root files

- `CHANGELOG.md`: `feat(outbound): add outbound delivery service`, `feat(outbound): add DKIM signing plugin`.
- No `coverage.config.json` change needed; `packages/outbound/src/**` passes 95/95/95.

## Adjacent issue (not changed)

- `packages/legacy/src/types/haraka.d.ts` declares `module '@haraka/email-address'` ambiently, which replaces the
  package's own `index.d.ts` for the whole `tsc` program (e.g. `parseEnvelope` is invisible). Outbound uses `Address`,
  which both declare. Moving that declaration into a legacy-only `paths` or deleting it would fix it.
