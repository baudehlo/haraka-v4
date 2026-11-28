# WP0: the interface freeze

Types and interfaces every later work package builds against (00 §4, 08 §9 WP0). Runtime code is limited to
decision constructors, `define*` helpers, ref/extension-point constructors, error classes, config shape constants,
MTA Hooks constants, config's `schema()` and the `haraka` definers' schema wrapper. Decisions this draft had to make are in [decisions-needed.md](decisions-needed.md); package.json changes it
needs are in [requests.md](requests.md).

## STATUS

- Draft 1 is complete for every package in the task list. Review round 1 (decisions-needed #2, #3, #8, #18, #29) is
  applied: explicit hook-map composition, the `haraka` definers taking a bare config shape or a Standard Schema, the
  `lifecycle` hook kind, no `ctx.onUndo` (replaced by the queue's terminal-event rule), the `com.harakamail` namespace.
- `@haraka/config` now has a real `schema()` (validation, coercion, defaults, secrets, JSON Schema export), because the
  `haraka` definers wrap bare shapes with it. It is tested to 100%.
- Type tests in `test/types/` pin the API: the 00 §4.2 sketches written against `haraka`, forbidden decisions,
  forbidden policy keys and needs, config inference for both schema forms, a hook-name clash that must not compile, and
  a third-party protocol package composing `HarakaHooks & MyHooks`.
- MTA Hooks types follow draft-degennaro-mta-hooks-02 (decisions-needed #29).
- Gaps: `@haraka/testing` has no WP0 types (not in scope); POP3/ManageSieve/JMAP get no types here (08 §2 out of
  scope).

## Conventions shared by every package

| Concern                           | Where                     | Rule                                                                                                                                                                                                                             |
| --------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ids                               | `core/ids.ts`             | Branded strings: `SessionId`, `TransactionId` (`<conn>.<n>`), `QueueId`, `TraceId`, `CommandId`, `TenantId`, `PrincipalId`, `AccountId`, `MailboxId`, `MessageId`, `ThreadId`, `BlobId`. `Modseq` is `bigint`; `Uid` is `number` |
| Logging                           | `core/log.ts`             | One `Logger`, bound to a `LogContext` (`conn_id`, `txn_id`, `queue_id`, `cmd_id`, `trace_id`, `tenant`, `account`, `origin`) or a `ProcessScope` marker (`boot`, `config`, `worker:3`). No logger without context                |
| Errors                            | `core/errors.ts`          | `HarakaError<Code>` with a stable `code` and `temporary`. Subclasses: `AbortError`, `PluginError`, `ConfigError`, `StoreError`                                                                                                   |
| Cancellation                      | `core/signal.ts`          | Async I/O takes `signal?: AbortSignal` as the last parameter; hooks read `ctx.signal`; core aborts with an `AbortError` reason                                                                                                   |
| Schemas                           | `core/standard-schema.ts` | Anything that validates takes a Standard Schema v1; `@haraka/config`'s DSL is one                                                                                                                                                |
| Hooks, contexts, needs            | explicit composition      | Each package exports its own hook map (`SmtpHooks`, `ImapHooks`, ...), context kinds and needs map; `haraka` composes `HarakaHooks`/`HarakaNeeds` with `extends`, so a clashing name fails to compile. No `declare module` anywhere |

Dependency order (no cycles):
`core` ← `config`, `wire`, `auth`, `queue`, `message-index` ← `smtp` (wire), `store` (config, message-index) ←
`imap` (wire, store, config, message-index), `legacy` (smtp, queue), `deliver` (auth, queue, store, message-index) ←
`haraka` (all protocol packages, for the composition).

## Hook kinds and composition

| Kind        | Semantics                                                                                     | Errors (`on_error`)                                     |
| ----------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `decide`    | series; first decision wins                                                                   | 4xx by default (421 at connect), or continue            |
| `provide`   | series; first value (or refusal) wins                                                         | as decide                                               |
| `transform` | series; each handler gets the previous value                                                  | as decide                                               |
| `check`     | parallel within a decide phase; returns findings, the policy decides (`defineCheck`)          | as decide                                               |
| `lifecycle` | every handler, in order, awaited, returns nothing, under the phase deadline                   | 4xx by default (421 at connect); an `init_*` crash stops startup |
| `observe`   | after the reply is written; never delays the protocol                                         | logged only                                             |

A hook map is an interface of `DecideSpec`/`ProvideSpec`/`TransformSpec`/`LifecycleSpec`/`ObserveSpec` entries; each
spec names a context kind (`ContextKind<Ctx, Target>`: what the handler gets, what the kernel builds it from). Core
has only `CoreHooks` (`init_*`, `log`) and generic machinery: `HookKernel<H>`, `definePluginFor<H>()`,
`defineCheckFor<H, Needs>()`, `definePolicyFor<H>()`. Plugin authors import the bound `definePlugin`/`defineCheck`/
`definePolicy` from `haraka`. A third-party protocol package binds its own: `definePluginFor<HarakaHooks & MyHooks>()`.

---

## @haraka/core

**Owns:** the hook kernel's contract, decisions, contexts, plugin/check/policy definitions, scopes, services and
extension points, error policy, out-of-process message schema, diagnostics channel names, and the shared conventions
above.

**Main types:** `CoreHooks` (`init_*`, `log`), the spec kinds `DecideSpec`/`ProvideSpec`/`TransformSpec`/
`LifecycleSpec`/`ObserveSpec`, `ContextKind` and the core kinds `ServerContext`/`SessionContext`/
`TransactionContext<B>`, `HookHandler<H, N, C>` (allowed decisions per hook are checked by the compiler),
`HookKernel<H>` with `LifecycleOutcome`, `Decision` and constructors `accept`,
`reject`, `tempfail`, `disconnect`, `discard`, `quarantine`, `cont`, `reply`; `DecidedBy`/`RecordedDecision`;
`Session`, `Transaction<B>`, `ServerCtx`/`SessionCtx`/`TransactionCtx<C, B>`; `ChangeLogEntry` (JSON-pointer paths);
`Notes` + `defineNote<T>()`; `ResultStore`/`PluginResults` (haraka-results shape); `definePluginFor<H>()`,
`defineCheckFor<H, Needs>()` (`needs` → typed `run` input, `when`, `defaults` keyed `finding=value`, optional
`policy`), `definePolicyFor<H>()`;
`ScopeKind`, `PluginBinding`, `ResolvedScope`, `ChainPlan`; `ServiceRef`, `ExtensionPoint`, DNS/KV/PubSub/Metrics/
RateLimiter/Clock/CertStore; `OnError`; MTA Hooks per draft-02 (`HookRequest`, JSON Patch
`HookResponse`, `RegistrationRequest`/`Registration`/`Subscription`/`Grant`, `DiscoveryDocument`, `HarakaExtension`
under `ext`, NDJSON lines), `ExternalPluginSpec`, `MilterSpec`, `PolicyDelegationSpec`.

**Built on by:** 00 Phase 1 (kernel, legacy runner), Phase 2 (inbound, scopes, metrics), every protocol package,
every native plugin port.

**Open:** the kernel's sync fast path is not visible in the types beyond `MaybePromise`; budgets (05 §8.3) are the
implementer's.

## @haraka/config

**Owns:** the field-type DSL (`'int=100'`, `'list'`, `'enum:a|b'`, `'secret?'`, `duration`, `bytes`), type
inference from it (`Infer<S>`), `ConfigSchema<T>` (a Standard Schema with `toJSONSchema()`), `${env:…}`/`${file:…}`
refs, env-override naming, `ConfigSnapshot`, `ReloadResult` (`swapped`, `unchanged`, `kept-old`,
`restart-required`), `ConfigLoader`, `LibraryConfig`, `ConfigError`.

**Main types:** `schema()` (implemented: coercion of ini strings, defaults, optional fields, bounds, frozen values,
secret paths, JSON Schema export; a malformed shape throws `CONFIG_SCHEMA` at definition time), `Shape`, `Infer`,
`JsonSchema`, `ConfigSnapshot`, `ConfigHandle`, `ReloadResult`. The loader, refs and reload are still types only.

**Built on by:** 00 Phase 2 "config v2"; every plugin; `imap.ini` and `store.ini` (shapes exported from imap/store).

**Open:** the legacy `this.config.get()` path reads through `ConfigLoader.raw`; whether it should instead stay on the
real haraka-config package (02 §4.9 says real haraka-config) is for the legacy WP.

## @haraka/wire

**Owns:** the sans-IO `Engine<In, Ev>` contract (`push`/`submit`/`transport` → `EngineAction[]`), transport events,
`DriverOptions` (TLS modes, PROXY v1/v2 with trusted sources, idle and write-stall timeouts, backpressure and
per-turn corking), `DriverConnection` (bound logger, `AbortSignal` on disconnect), `ProtocolHandler`, `WireDriver`.

**Built on by:** `smtp` and `imap` engines; 08 WP9 (wire extraction); outbound client pools; POP3/ManageSieve later.

**Open:** COMPRESS and STARTTLS are driver-side stream swaps requested by actions; the order guarantee (flush, then
swap) is documented, not typed.

## @haraka/smtp

**Owns:** the SMTP/LMTP command AST, server and client engine events/inputs and options (line limits, bare-LF policy,
early talker), the ESMTP extension registry (STARTTLS … LIMITS, DELIVERBY, MT-PRIORITY), LMTP per-recipient replies,
the legacy reply table type (`RespondHook` × `LegacyVerdict` → `ReplyRule` with effects such as `loop`,
`pop-recipient`, `next-phase`), and the session hooks: `SmtpHooks<B>` (every v3 SMTP session hook plus NEW
`tls_cert`, `auth`, `rcpt_rewrite`, `body_filter`; `connect_init`, `rset`, `quit`, `reset_transaction` are
`lifecycle`), `SmtpNeeds<B>`, `QueueReceipt`, `BodyPartInfo`.

**Built on by:** 00 Phase 1 (engine + 2026 parser tests), Phase 2 (inbound), Phase 3 (outbound client), `legacy`.

**Open:** the table's data (01 §2.5) is the legacy WP's; WP0 freezes only its shape.

## @haraka/legacy

**Owns:** `LegacyHookRunner` (port of plugins.js:394-605, from the trial build), `LegacyResult`,
`LegacyDecisionMapper` (the one `{retval,msg}` → `Decision` point), compat surfaces `LegacyConnection`,
`LegacyTransaction`, `LegacyPlugin`, `LegacyHMailItem`, `LegacyServer`, `LegacyOutbound`, `LegacyMessageStream`,
`AddressShape`, strict-legacy traps and the load report for `haraka plugins audit`.

**Built on by:** 00 Phase 1 exit check (org plugin suites), the v4-backed haraka-test-fixtures.

**Open:** how `this.config` is provided (see config). The compat surfaces mirror the trial build; every field a
plugin suite touched there is listed, others are expandos.

## @haraka/queue

**Owns:** `QueueStore` (enqueue durable before 250, leases, ready queues per destination, admin list/retry/remove/
suspend, stats), `QueueItem` with `tenant`, `traceId`, `tlsPolicy`, `tlsAttempts`; `TrafficClass` incl. `local`,
`dsn`, `report`; `TlsPolicy` (06 M9) and RFC 8460 failure types; `OutboundTransport`; `MxHost`; `DeliveryContext`;
`OutboundHooks`: the v3 outbound hooks (`pre_send_trans_email`, `send_email`, `get_mx`, `deferred`, `bounce`, `delivered`) plus NEW `route`,
`tls_policy`, `delayed`; `V3QueueFileName`. The queue store contract is TSDoc on `QueueStore`. Its terminal-event rule
(`AttemptEnd`): every attempt reports each recipient exactly once (`delivered`, `bounce`, `deferred`), or the item
once as `delayed` after a `send_email` DELAY, so counters raised per attempt never leak (decisions-needed #18).

**Built on by:** 00 Phase 3 (FS store reading a v3 queue, pools, PIPELINING, MTA-STS/TLS-RPT), `deliver`, Postgres
queue in 4.x.

**Open:** retry schedule and bounce classification data files are not typed beyond `OutboundOptions`.

## @haraka/auth

**Owns:** `SaslMechanism`/`SaslExchange`/`SaslService` (PLAIN, LOGIN, SCRAM-SHA-256(-PLUS) with RFC 9266
channel binding, OAUTHBEARER, XOAUTH2, EXTERNAL), `AuthResult`, `DirectoryBackend` (principals, aliases, lists,
groups, domains, quotas, app passwords, SCRAM secrets, tokens, admin CRUD), `AddressResolution`,
`AuthFailureSink` (feeds `ban/`). `AuthIdentity` itself is in core, because sessions carry it.

**Built on by:** 00 Phase 2 (native AUTH with the v3 facade), 08 WP8/WP9, deliver, JMAP/DAV later.

**Open:** TOTP/WebAuthn (web only) are not typed; the v3 `check_plain_passwd` facade belongs to legacy.

## @haraka/deliver

**Owns:** the per-recipient local delivery step (07 §4.2): `LocalRecipient`, `SieveAction`/`SieveRunner`,
`Classification`, `RecipientOutcome`, `LmtpStoreTarget` (Level A), `DeliverService`, `LocalDeliveryContext`,
`DeliverHooks` (`deliver_resolve`, `deliver_sieve`, `deliver_classify`, `deliver_encrypt`, `delivered_local`).

**Built on by:** the store track's LMTP boundary (00 §9.10), sieve package, spam training.

**Open:** where a Sieve `redirect` is enqueued (assumed: the outbound queue, class `remote`).

## @haraka/message-index

**Owns:** the 08 §5 schema: `MessageIndex` (blob id, size, header range, MIME tree with byte ranges, ENVELOPE,
BODYSTRUCTURE, JMAP bodyStructure + text/html/attachment part lists, PREVIEW, charsets, `SortKeys` incl. RFC 5957
display keys, `ThreadKeys`, `IndexedText`), `Collation`, the streaming `IndexBuilder`, and the lazy `MimeTree` the
MTA DATA path uses: `MimeBody` (core `MessageBody` + `mime()`) and `MimeNeeds` (`mime`), composed by `haraka`.

**Built on by:** 08 WP4 (oracle: Dovecot diff), WP5, WP7, WP11, the MTA's lazy MIME.

**Open:** the stored encoding of the index (JSON, CBOR, columns) is the driver's.

## @haraka/store

**Owns:** `AccountStore` (08 §6.5, plus `replace`, `resolvePart`, `searchAccount`, `blobWriter`, `watch`, a
`ChangeOrigin` on every mutation), `StoreService`, `MailStoreDriver` + `AccountDriver` with the 08 §6.1 contract as
TSDoc, `BlobStore`, `SearchIndex` (candidates, ranked, watermark, capabilities incl. `semantic`), `Notifier` with
NOTIFY-ready `MailboxSet`, `Change` log entries, `ChangesResult` (`expired` → full resync), `StoreError` codes mapped
to RFC 5530, `AccountContext` and `StoreHooks` (observe: `message_appended`, `flags_changed`, `message_moved`,
`message_expunged`, `mailbox_changed`), `store.ini` shape, driver extension point.

**Built on by:** 08 WP5a (contract + conformance kit), WP5b–d (drivers), WP6, WP7, JMAP later.

**Open:** paging granularity of `fetchMeta` is a driver choice under the 5 ms step rule; the RPC framing to store
processes (WP5b) is not typed here.

## @haraka/imap

**Owns:** `Framer`/`FramerEvent`/`FramerLimits` (08 §4.1), the full `Command` AST for Must, Should and Later tiers,
`SearchKey`, `FetchItem`, `SequenceSet` (incl. `$`), `ParseError`, `GrammarModule`, typed `Response` incl. every
response code in scope, `Encoder`, `ImapEngine` events/inputs, `MailboxView`, `CommandHandler`, `ImapCapability`,
`ImapContext` and `ImapHooks` (`imap_connect`, `imap_auth`, `imap_capabilities`, `imap_command`, `imap_append`,
`imap_disconnect`),
`imap.ini` shape (08 §7 limits).

**Built on by:** 08 WP1–WP3, WP6, WP8, WP9, WP11.

**Open:** Later-tier command shapes (NOTIFY, URLAUTH, UIDBATCHES, XAPPLEPUSHSERVICE) follow the RFCs as read for WP0
and get their final review when those WPs start.

## haraka

**Owns:** `CreateServerOptions` (config dir or plain objects, plugins by value, external specs, injected services,
queue and store drivers), `Server` (`listen`, `inject` for the test kit, `reload`, `health` for /livez and /readyz,
`explain`, `drain`, `close`), `AdminRoute` + `adminRoutesExtensionPoint` (native replacement for `init_http`).
The plugin-author entry point: `HarakaHooks` (`CoreHooks`, `SmtpHooks<MimeBody>`, `ImapHooks`, `StoreHooks`,
`DeliverHooks`, `OutboundHooks`), `HarakaNeeds`, and the bound `definePlugin`/`defineCheck`/`definePolicy`. Their
`config.schema` takes a bare DSL shape (wrapped with `schema()`) or any Standard Schema, told apart by `~standard`;
core only ever sees Standard Schema. Re-exports core and `schema`.

**Built on by:** the CLI, the test kit, embedders (Cloudron, Poste.io).

**Open:** none for WP0.
