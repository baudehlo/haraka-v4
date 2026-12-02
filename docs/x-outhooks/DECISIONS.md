# x-outhooks decisions

v3 plugins on outbound hooks (`get_mx`, `send_email`, `deferred`, `bounce`, `delivered`, `pre_send_trans_email`).
Sources: Haraka v3.4.2 `outbound/hmail.js`, `outbound/index.js`, `outbound/todo.js`, `plugins.js`, `docs/Outbound.md`
(MIT); haraka-net-utils `HarakaMx` (MIT, used as a dependency); the org plugins in `harness/results.json` (MIT).

## X1. One table of v3 call shapes

- Decision: `v3Hooks` (`packages/kernel/haraka/src/legacy/hooks.ts`) lists every hook v3.4.2 runs (34, from its `run_hooks`
  calls) with the compat object v3 passed (`connection`, `server`, `hmail`), the params builder and, where v3's
  `<hook>_respond` differs from the generic mapping, the verdict reader. `legacyPluginDefinition` wraps only hooks in
  this table; the compat object comes from the kernel context (`ctx.session`, `ctx.server`, `ctx.delivery`).
  `legacy-hooks.test.ts` runs a one-method plugin per row through the real kernel and hook table.
- Why: the old `paramsFor` assumed a session, so every delivery-context hook threw.
- Alternative: keep wrapping any registered hook, defaulting to `args[0]`. A v3 plugin could then reach v4-only hooks
  (IMAP, store events) with no compat object.
- Change: add a row to `v3Hooks` and to `argsOf` in the test.

## X2. `HMailItem` over one delivery attempt

- Decision: `HMailItem` (`packages/kernel/legacy/src/hmail.ts`): `todo` (`domain`, `mail_from`, `rcpt_to` of the pending
  recipients, `notes` as haraka-notes, `queue_time`, `uuid` = queue id, `force_tls` false), `num_failures`,
  `filename` = queue id, `notes` = `todo.notes`, `bounce_error`, v3 log methods. One per attempt and address shape.
  `path` is null.
- Why: v4 queue items are immutable records in FS, memory or Postgres stores; no single readable file exists.
  `todo.uuid` is the queue id because log lines and `haraka explain` use it.
- Alternative: expose the FS store's current file name. It changes on every lease and does not exist for other stores.
- Change: `hmail.ts`.

## X3. `send_email`: only DELAY counts

- Decision: `DELAY <s>` → `tempfail` with `retryAfter`; every other verdict, OK included, goes on to `get_mx`.
- Why: hmail.js `send_email_respond` reads only DELAY; docs/Outbound.md says the same. The brief said "OK = handled";
  mapping OK to native `accept` would mark undelivered mail delivered.
- Change: `send_email.answer` in `hooks.ts`.

## X4. `get_mx` answers through v3's `HarakaMx`

- Decision: an OK answer (object, array, `host`, `host:port`, `[ip]:port`, `smtp://`, `lmtp://`) is parsed by
  haraka-net-utils `HarakaMx`, then mapped to `MxHost` (`using_lmtp` → `lmtp`, `auth_*` → `auth`, `bind` → `bindIp`;
  port defaults 25, LMTP 24). DENY → reject 550 5.1.2, DENYSOFT → tempfail 450 4.1.2 (v3's DSN codes). An OK without
  an exchange, or with a unix socket `path`, is a plugin crash (the attempt defers).
- `bind_helo` and `notes.outbound_helo` are ignored: v4 has no per-MX HELO.

## X5. `deferred` and `bounce` keep v3's verdicts (WP0 change)

- Decision: `deferred` gains `tempfail` with `retryAfter` (v3 `DENYSOFT <seconds>`); `bounce` becomes a `decide` hook
  with `discard`, run before the DSN is queued. v3 verdicts: `deferred` CONT keeps the delay, DENYSOFT `<s>` replaces
  it, anything else drops the mail; `bounce` anything but CONT sends no DSN (the recipient is still recorded bounced).
- Why: v3 plugins use both to drop mail or suppress bounces (docs/Outbound.md). An observe hook cannot answer.
- Alternative: keep `bounce` observe and document the gap. Rejected: the brief asks for v3 semantics.
- Cost: `bounce`, like `deferred`, now fires before the state write; a crash between them repeats the hook on the
  next attempt. `delivered` still fires after it.
- Change: `packages/services/outbound/src/hooks.ts`, `OutboundHooks` in `packages/storage/queue/src/outbound.ts`, `#finish` in
  `runner.ts`; row in docs/wp0/changes.md.

## X6. An MX marked `lmtp` uses the LMTP transport

- Decision: when the first routed host has `lmtp: true` and the destination's transport is `smtp`, the runner uses
  the `lmtp` transport with the LMTP hosts only.
- Why: the transport was chosen by `Destination.transport` alone, so `MxHost.lmtp` from `get_mx` (v3 `using_lmtp`,
  `lmtp://` routes) was spoken to with EHLO. Found by the recipient-routes and qmail-deliverable runs.
- Change: `#run` in `runner.ts`.

## X7. `pre_send_trans_email` runs on relayed mail before the core enqueue

- Decision: `SessionDriver.#queue` runs it (lifecycle) when `queue_outbound` falls through to the core enqueue, with
  the session's compat Connection (it carries `transaction`). A crash answers 451 like other hooks; a verdict is
  ignored, as in v3 (`pre_send_trans_email_respond` ignores it).
- Gap: mail a v3 plugin sends with `outbound.send_email`/`send_trans_email` does not run it; that path has no v4
  transaction or session to run a transaction hook on. DSNs do not run it either (v3 did, through `send_email`).

## X8. `send_trans_email` keeps the transaction notes

- Decision: the legacy `outbound.send_trans_email` passes `transaction.notes`; `queueSender` stores them as JSON on
  the item (as `defaultEnqueue` does).
- Why: v3's TODOItem kept them; qmail-deliverable routes on `hmail.todo.notes.get('queue.wants')`.
