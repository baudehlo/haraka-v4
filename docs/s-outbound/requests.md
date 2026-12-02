# s-outbound: requests

## For s-server (composition, `packages/kernel/haraka`)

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
  should pass the same scenarios (`packages/services/outbound/test/memory-queue.test.ts` is a start for a queue conformance kit).

## For s-server: mail authentication and filtering

- Default plugin set: `spf`, `dkim`, `arc`, `dmarc` checks and the `auth_results`, `junk` policies from
  `@haraka/mailauth` on inbound listeners (not on submission, where the client is authenticated); `rspamd`/`clamav`
  checks when configured; `junkClassify` on `deliver_classify`; `rspamd_learn` with the store hooks.
- The store observe hooks' ContextSpec must set `ContextView.event` (the `AccountEvent`), so `ctx.event` works.
- The transaction notes must reach the queue item's `notes` (the `junk` note carries the Junk filing to delivery).
- `MessageBody.stream({ edited: false })` must give the bytes as received (DKIM/ARC verification, Rspamd, ClamAV).

## Root files

- `CHANGELOG.md`: `feat(outbound): add outbound delivery service`, `feat(outbound): add DKIM signing plugin`,
  `feat(mailauth): add SPF, DKIM, ARC and DMARC checks`, `feat(rspamd): add Rspamd check and training`,
  `feat(clamav): add ClamAV check`, `fix(core): treat check results as findings`.
- No `coverage.config.json` change needed; `packages/services/outbound/src/**` passes 95/95/95.

## Adjacent issue (not changed)

- `packages/kernel/legacy/src/types/haraka.d.ts` declares `module '@haraka/email-address'` ambiently, which replaces the
  package's own `index.d.ts` for the whole `tsc` program (e.g. `parseEnvelope` is invisible). Outbound uses `Address`,
  which both declare. Moving that declaration into a legacy-only `paths` or deleting it would fix it.
