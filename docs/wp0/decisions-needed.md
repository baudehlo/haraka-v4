# WP0: choices the design docs leave open

Each row: what I chose for draft 1, and the main alternative. Rows marked **review** change a sketch in 00/08 or are
likely to be argued about.

## Structure

| # | Where | Choice | Alternative |
|---|---|---|---|
| 1 | all | Shared ids, `Logger`, `HarakaError`, Standard Schema and the signal rule live in `@haraka/core`; every package depends on core; no cycles | A separate leaf package (`@haraka/types`); the package list was fixed |
| 2 | core | **review** Other packages add hooks, contexts, `needs` keys and `MessageBody.mime()` by TypeScript declaration merging on core interfaces (`HookMap`, `CtxMap`, `TargetMap`, `NeedMap`, `MessageBody`) | Core owns every hook's types (needs imap/store/queue types → package cycles), or a string-keyed registry with weaker types |
| 3 | config | **review** Plugin config takes a Standard Schema; the DSL is wrapped: `schema: schema({ main: { max_rcpts: 'int=100' } })`, not the bare object of the 00 §4.2 sketch | Core accepts DSL objects directly, which makes core depend on config |
| 4 | config | Refs are `${env:NAME}`, `${env:NAME:-fallback}`, `${file:PATH}`, whole-value only | `file:/path` as a bare prefix (00 §3.2.5 wording) |
| 5 | config | Env override of any key: `HARAKA_<FILE>__<SECTION>__<KEY>`; a field may name its own variable | Single-underscore or dotted names |
| 6 | config | Library mode: one object per config file keyed by basename (`{ smtp: {...}, plugins: [...] }`); env overrides off unless `env: true` | Env on by default in library mode too |
| 7 | config | Fields can be marked `restart`; a reload that changes only those reports `restart-required` and keeps old values | All fields hot-reloadable |

## Hooks and decisions

| # | Where | Choice | Alternative |
|---|---|---|---|
| 8 | core | **review** v3 hooks that run every handler and ignore verdicts (`connect_init`, `reset_transaction`, `rset`, `quit`, `init_*`) are `observe` with `blocking: true` (awaited, cannot change the outcome) | A sixth kind `lifecycle` |
| 9 | core | `provide` hooks may also return a refusal decision (`lookup_rdns` DENY → 554 loop in v3); decisions are told from provided values by their `action` key, so provided values must never have one | Wrap provided values: `provided(v)` |
| 10 | core | `queue`/`queue_outbound` are `provide` hooks returning a `QueueReceipt` (00 §4.1 table) | `decide` hooks with `accept(text)` |
| 11 | core | Decision set: accept, reject, tempfail, disconnect, discard, quarantine, continue, plus `reply` (the plugin answered: `unrecognized_command`, `imap_command`). v3 DENYDISCONNECT = `reject(…, { disconnect: true })` | Separate `rejectDisconnect` actions; no `reply` (keep it legacy-only) |
| 12 | core | Bare `disconnect()` sends 421 4.3.2 at session phases | No reply |
| 13 | core | Crash replies under on_error=tempfail: 451 4.3.0; 421 4.3.0 + close at connect; IMAP `NO [UNAVAILABLE]`. Also applies to an invalid return value | 451 4.7.0; no `invalid-return` category |
| 14 | core | NEW native hooks: `tls_cert` (provide), `auth` (decide, after SASL), `rcpt_rewrite` (transform, alias expansion, one → many), `body_filter` (transform per MIME part); outbound `route`, `tls_policy` | Fewer hooks, more extension points |
| 15 | core | `vrfy` gives native handlers the argument; the legacy stage still passes none (v3) | No argument anywhere |
| 16 | core | `deny` hook (native) may return `accept` = override, matching v3 OK; it sees the `RecordedDecision` | Native plugins use policy instead and `deny` stays legacy-only |
| 17 | queue | Native `deferred` must return `discard` explicitly to drop mail; anything else keeps the deferral (v3 deleted on any non-CONT/DENYSOFT, 00 §10) | Keep v3 semantics for native too |

## Checks, policy, state

| # | Where | Choice | Alternative |
|---|---|---|---|
| 18 | core | **review** Compensation is `ctx.onUndo(step)` (any transaction hook), not an `undo` returned by a check (00 §6) | `run` returns `{ findings, undo }` |
| 19 | core | Findings are stored as top-level keys of the check's `results` entry (`results.get('spf').mfrom`) | A nested `findings` key |
| 20 | core | Policy order per phase: ini rules (`finding=value` equality only) → the check's own `policy` → phase-wide `definePolicy` hooks (see `proposed`) | Phase policy first |
| 21 | core | `when` is a declarative object (`relaying`, `tls`, `authenticated`, other checks' findings) or a predicate; only the object form works for external checks | Predicate only |
| 22 | core | Typed notes hold JSON values only, in every scope; shared live objects (clients) are services | Allow any value in server/session notes |
| 23 | core | `MessageId` = RFC 8474 EMAILID / JMAP Email id, per account, stable across COPY/MOVE. The name clashes with the `Message-ID` header (that is `ThreadKeys.messageId`) | Rename to `EmailId` |
| 24 | core | `AccountId` and `PrincipalId` are distinct ids; an individual principal has one account | One id for both |
| 25 | core | `Modseq` is plain `bigint`, `Uid` plain `number` (unbranded, for arithmetic) | Brand them too |
| 26 | core | Plugin-facing `Address` is a structural interface matching `@haraka/email-address`; the dependency is requested, not used yet | Import the class type now |
| 27 | core | `SessionCtx` has shortcuts `remote` and `dns` (00 §4.2 sketches use `ctx.remote.ip`, `ctx.dns`); `TransactionCtx.headers` = `txn.headers` | No shortcuts |
| 28 | core | IMAP sessions have their own `ImapSessionState`, not the SMTP `Session` | One base session type for all protocols |
| 29 | core | **review** `external.ts` now follows draft-degennaro-mta-hooks-02 as written. Changes from draft 1: the response is an RFC 6902 JSON Patch against the hook request, with 204 or an empty patch meaning no change (§6.1). Validation compares states and checks grants by path, using `values`/`max`/`relax` (§4.1.2, §6.2, §6.3). The stages are connect/ehlo/mail/rcpt/data and route/transmit/delivery/dsn (§2.3, §11.3.1); there is no `auth` stage. The request now has the §5.2–5.10 objects (`action`, `decidedBy`, `response`, `timeoutMs`, `traceId`, `session`, `envelope` with recipient statuses and routes, `message` as a JMAP Email or `rawMessage`, `senderAuth`, `queue`, `capabilities`, `ext`). The action ranks (§11.3.2) and the HTTP header names (§5.1) are exported as constants. Added: discovery (§3); registration held by the scanner, with `Subscription`, filters, grants and `onFailure` (§4.1–4.4); Problem Details error codes (Appendix A). Haraka data goes only in `ext["io.github.haraka"]` (§5.8): txn id, findings, change log, decisions, relaying. Ids the draft already carries are not repeated (`session.id`, `queue.id`, `traceId`). NDJSON over a unix socket stays as a second transport, carrying the same objects in `NdjsonRequest`/`NdjsonReply` lines. Open: the namespace must be a reverse domain the project controls (`io.github.haraka` assumes the GitHub org). The kernel maps a patched `action`+`response` to a Decision: `reject` with a 4xx reply becomes `tempfail`, and `disconnect` sends 421 | Use a domain the project owns for the namespace; propose Haraka's additions as registry entries instead of `ext` |

## Store and IMAP

| # | Where | Choice | Alternative |
|---|---|---|---|
| 30 | store | Every `AccountStore` mutation takes a `ChangeOrigin` (protocol + session), so store observe hooks know who moved a message into Junk | Infer origin from context (AsyncLocalStorage) |
| 31 | store | Added to the 08 §6.5 sketch: `replace` (REPLACE), `resolvePart` (CATENATE/URLAUTH), `searchAccount` (MULTISEARCH/JMAP), `blobWriter` (streamed APPEND), `watch`, `emailIds`; MULTIAPPEND = `append` with several messages, one commit | Separate methods per extension later |
| 32 | store | A store-level `SearchQuery` tree, separate from the IMAP `SearchKey` AST; the session compiles one to the other. Drivers declare which keys they evaluate (`queryKeys`) | Pass the IMAP AST to the store |
| 33 | store | `flags` change-log entries carry a `UidSet` (one entry per STORE page), not one per UID | One per UID |
| 34 | store | `changesSince` returns `expired` explicitly when tombstones are gone (08 §6.1) | Throw a StoreError |
| 35 | store | `store.ini` default search driver `fts5` as a placeholder until WP7 picks (08 §11 open 1); process count 0 = half the cores | No default |
| 36 | imap | Unknown/plugin verbs are an `X-UNKNOWN` command that reaches `imap_command`, which may `reply` | Reject unknown verbs in the parser |
| 37 | imap | `imap.ini` defaults: LOGINDISABLED before TLS, COMPRESS on (08 §11.6), Later-tier extensions off | — |
| 38 | queue | One `QueueItem` per destination (v3's split per domain, `QueueId` = `<txn>.<k>`); local delivery is the `store` transport on class `local` | One item per transaction with per-recipient routing |
| 39 | legacy | Per-plugin `on_error` replaces the trial build's global `ErrorPolicy`; `continue` gives v3's CONT for both a sync throw and a rejection | Keep a global switch |
| 40 | wire | Timers and clocks are driver-owned; engines ask with `set-timer`/`clear-timer` actions | Engines read an injected clock |
