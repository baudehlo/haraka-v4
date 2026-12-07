# deliver: the local delivery step (07 §4.2)

Package `@haraka/deliver`, branch `s-server-deliver`. WP0 types in `src/index.ts` are unchanged; the implementation is
in new files re-exported from it.

## What is built

| Export | File | What |
| --- | --- | --- |
| `createDeliverService(opts)` | `src/service.ts` | `DeliverService` for `local` queue items: resolve → per-account fork → Sieve → classify → [encrypt] → `AccountStore.append` |
| `deliverHookTable`, `localDeliveryContext` | `src/hooks.ts` | `HookTable<DeliverHooks>` and the `ContextSpec<LocalDelivery>`; `haraka` spreads the table into the composed one |
| `startLocalDelivery(opts)` | `src/worker.ts` | leases `local` destinations, delivers, ends every attempt with `complete`/`defer`; `drain(ms)`, `close()` |
| `createLmtpHandler(opts)` | `src/lmtp.ts` | LMTP-in (RFC 2033) `ProtocolHandler` for `@haraka/wire`: SMTP engine in `lmtp` mode, straight into `DeliverService`, one reply per recipient |
| `createLmtpStoreTransport(opts)` | `src/lmtp-out.ts` | Level A: `OutboundTransport` that hands mail to an external store over LMTP |
| `toAddress`, `splitDetail`, `junkReason` | `src/address.ts`, `src/classify.ts` | helpers |

### Resolve (per queue recipient, recursive)

Order for one address: directory `resolveAddress` → subaddress (`user+detail@`, base address looked up, detail kept)
→ domain alias (`DomainInfo.kind = alias` rewrites to `aliasOf`) → `deliver_resolve` plugins → domain catch-all
(`DomainInfo.catchAll`) → unknown (550 5.1.1, DSN fields).

- `principal`: disabled → 550 5.2.1. With an account → a local copy. Without one (group) → its `members`, by id.
- `alias` targets, `list` members and `forward` targets are resolved again, one hop deeper. A target the directory does
  not know in a domain we do not hold (or a `relay` domain) is forwarded. `forward.keepCopy` also keeps a copy for the
  address's owner (`directory.lookup`).
- Loops: an address seen on the same branch is skipped; a branch deeper than `maxDepth` (10) is 550 5.4.6. A recipient
  that reached nothing is 550 5.4.6.
- Directory errors defer the recipient (451 4.4.3).

### Fork, Sieve, classify, store

- One copy per account per item: a second recipient reaching the same account gets the same `stored` outcome.
- Sieve: `SieveRunner.script(account)`, then `run`; no runner or no script = `keep`; a runner error = implicit keep
  (RFC 5228 §2.10.6). Then the `deliver_sieve` transform. Actions: `keep`, `fileinto` (`:create`, `:specialuse`, flags;
  a missing mailbox without `:create` keeps in INBOX, RFC 5228 §4.1), `discard`, `redirect` (through `forward`),
  `reject`/`ereject` (550 5.7.1). `vacation` and `notify` are logged and ignored (s-sieve).
- Classify: `deliver_classify` decides (`accept` Inbox, `quarantine` Junk or `quarantine(reason, mailbox)` that
  mailbox, `reject`, `tempfail`, `discard`); with no decision the built-in policy files the copy in Junk when
  `opts.junk(item)` returns a reason (default `junkReason`: `notes.spam`, `notes.spamassassin.flag === 'Yes'`,
  `notes.rspamd.is_spam`). Junk = the account's `\Junk` mailbox, else one named `Junk`, else created with `\Junk`.
- Store: account opened (created with `ensureAccount` on first delivery), quota checked against `Principal.quota`
  (552 5.2.2), bytes through `deliver_encrypt`, one blob per account, appended with `ChangeOrigin { protocol:
  'deliver', session: item.origin.session }`. `delivered_local` observes each account's outcome.
- Memory (docs/stream ST7): the worker hands `deliver` a `MessageSource` it re-opens (`queue.body(id)`), the session
  its body (`direct_local`). Up to `deliver.ini max_in_memory` (1 MiB) the message is read into memory once and
  stored through `appendRaw`; above, `hold` keeps only the size and every pass re-reads it (the index from one pass,
  the blob write streamed through `blobWriter`, Sieve `body()`, redirects). A plain stream is copied to the encrypted
  spool first.
- Store errors: `STORE_OVER_QUOTA`/`STORE_LIMIT` 552 5.2.2, `STORE_TOO_BIG` 552 5.3.4, `STORE_NO_PERMISSION` 550 5.7.1;
  everything else (temporary or not, and unknown errors) defers 451 4.3.0. A plugin crash defers (00 §9.1).
- Logs: every line is bound to `queue_id`, `trace_id`, `txn_id` (from `item.origin.txn`), `tenant`, and `account` per
  copy. The service publishes `haraka:delivery:start`/`haraka:delivery:end` (`DeliverChannels`), which
  `tools/log-ids` `marksFromChannels` reads.

### Worker

`startLocalDelivery({ queue, deliver, log, concurrency = 4, leaseMs = 5 min, retrySchedule, classes = ['local'],
onAttemptEnd })`. Wakes on `queue.onReady` and on one timer for the earliest future `nextAt` from `ready()`; never polls.
Each attempt maps outcomes to recipient statuses: stored/forwarded/discarded → `delivered`, rejected → `bounced` (with
`dsn`), deferred or missing → `deferred`. Any deferred → `defer(lease, now + schedule[item.attempts])`, else
`complete`. Past the schedule a deferred recipient bounces with 550 5.4.7. `onAttemptEnd` gets the `AttemptEnd` events
(`delivered`, `bounce`, `deferred`), each recipient exactly once. Drain past its deadline aborts deliveries; they defer
with 451 4.3.2 for an immediate retry and do not count towards expiry.

### LMTP-in

`createLmtpHandler({ deliver, me, maxMessageBytes = 50 MiB, maxInMemory = 1 MiB, spoolDir?, checkRcpt? })`. Advertises
PIPELINING, 8BITMIME, SMTPUTF8, SIZE, ENHANCEDSTATUSCODES, CHUNKING; DATA and BDAT both end in per-recipient replies
(stored/forwarded/discarded → 250 2.0.0). Nothing is queued: a deferred recipient gets its 4xx and the client retries.
The synthetic queue item's id is the transaction id (`<conn>.<n>`), so its lines carry `conn`-derived `txn_id` and
`queue_id`. Past `maxInMemory` the data goes to the encrypted spool as it arrives (`SpoolPause` stops reading while the
disk is behind); a spool failure is 452 4.3.1 per recipient; delivery re-reads the message from the spool (ST9).

### LMTP-out (Level A)

`createLmtpStoreTransport({ target: LmtpStoreTarget, me, name? })`: one connection per attempt; LHLO, MAIL, RCPT
(pipelined when `target.pipelining`), DATA only if a recipient was accepted, per-recipient replies → `delivered`/
`deferred`/`bounced`. Greeting/LHLO/MAIL/DATA refusals and lost connections apply to every unanswered recipient.

## Decisions

| Decision | Why | Main alternative | How to change |
| --- | --- | --- | --- |
| Any deferred branch defers the whole queue recipient (at-least-once) | no mail is lost; queue items track only original recipients | track expanded recipients in the item (needs a queue field) | `aggregate()` in service.ts |
| Plugins (`deliver_resolve`) run before the catch-all | external alias maps must win over a catch-all | catch-all first (directory wins) | `Resolver.#lookup` |
| Classification applies to `keep` only; explicit `fileinto` wins | the user's own rule is intent; reject/tempfail/discard still apply to all | classify overrides fileinto | `execute()` |
| `quarantine` without a mailbox files in Junk | there is no operator quarantine for local mail yet | `queue.quarantine` | `classify()` |
| The body is read into memory once per item | the index, Sieve body, every account's blob and forwards reuse it; SIZE bounds it | spool to a temp file | `readAll()` |
| Permanent store errors other than quota/size/permission defer | a store bug should retry until the schedule ends, not bounce at once | bounce every permanent error | `storeFailure()` |
| Accounts are delivered one after another | bounded load on the store per item | `Promise.all` | `deliver()` |
| Forwards/redirects go through an injected `forward` seam; without one they defer 451 4.3.5 | the outbound queue and SRS are the server's | enqueue on a `QueueStore` here | `DeliverServiceOptions.forward` |
| Local retry schedule `LOCAL_RETRY_SCHEDULE` (1 min … 1 day, ~4 days) | a store outage should not bounce mail quickly | the outbound schedule | `retrySchedule` |

## Gaps

- **`ctx.delivery` is not set at run time.** The kernel's `HookContext` exposes only core fields (`session`, `txn`,
  ...), so a `DeliverHooks` handler cannot read `ctx.delivery` although `LocalDeliveryCtx` types it. The view object
  carries `delivery` already. Needs a core change (owner: core/kernel), e.g. `HookContext` exposing extra fields of the
  `ContextView` (`view.extra`), or a `ctx.target`. Until then handlers use their args (`deliver_resolve` gets the
  address, `deliver_encrypt` the principal).
- Sieve `vacation`, `notify` are ignored (s-sieve). `redirect` copies use the `forward` seam; no SRS here.
- DSN messages for bounces are not built here: the `report` option hands final recipients, before the attempt is
  recorded, to the outbound DSN reporter (`dsnReporterRef`, docs/x-wiring/DECISIONS.md W1–W6).
- LMTP-out has no TLS (creating a transport with `tls: true` throws) and no connection reuse. LMTP-in has no STARTTLS
  or AUTH; run it on a private socket.
- The tests use an in-memory `QueueStore` (`test/support/memory-queue.ts`); the FS store is not wired in yet.
- The lockfile changed for the new `@haraka/smtp`, `@haraka/wire` and dev `@haraka/testing` dependencies.

## Numbers

48 tests, about 0.5 s. Coverage of `packages/services/deliver/src`: lines 99.7%, branches 97.3%, functions 98.3%.

## Re-run

```sh
node --test packages/services/deliver/test/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/services/deliver/src/**' packages/services/deliver/test/*.test.ts
```

Tests listen on 127.0.0.1 ports 21900-21999.

## Sources

RFC 2033 (LMTP), RFC 5228 (Sieve), RFC 5233 (subaddress), RFC 5490 / RFC 8579 (`:create`, `:specialuse`), RFC 3463
(status codes), RFC 3464 (DSN fields), RFC 6154 (special-use `\Junk`); research 07 §4.1-4.2. No other server's source
was read.
