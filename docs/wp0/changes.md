# WP0 interface changes

Each row: date, package, change, why, who is affected.

| Date | Package | Change | Why | Affected |
| ---- | ------- | ------ | --- | -------- |
| 2026-11-28 | smtp | `SmtpServerInput` `reply`: field `then` renamed `after` (type `ReplyThen` unchanged); when omitted, the reply code picks the mode (354 data, 334 auth-continue, 221/421 close) | An object literal with a `then` key fails Biome's `noThenProperty` (a thenable hazard), so every session would need a suppression | t1-smtp only (no other package builds the input yet) |
| 2026-11-28 | wire | `ProtocolHandler.onOpen?(conn)` added (optional) | The handler had no hook between accept and the first byte, so a session could not send its greeting (SMTP 220, IMAP `* OK`) | t2-imap (optional, additive) |
| 2026-11-28 | smtp | `SmtpClientEvent` gains `tls-established` (with `TlsInfo`) | The client session must see the negotiated TLS to apply the per-message TLS policy (verify, MTA-STS) and to know EHLO is needed again; the event set had none | t1-smtp only (outbound/queue later) |
| 2026-11-28 | core (`plugin.ts`) | `CheckDefinition.when` predicate is typed through a method signature (`WhenPredicate<Ctx>`), so its parameter is bivariant | A check with a typed `when` predicate did not fit `AnyPluginDefinition` (function-typed properties are contravariant), so the loader could not hold it | none: same accepted values |
| 2026-11-28 | core | Added runtime exports: `createKernel`/`Kernel` (`abort`, `sameChains` beyond `HookKernel`), `HookTable`/`HookInfo`, `serverContext`/`sessionContext`/`transactionContext`, `resolveScope`, `compileRule`, logger/notes/results/services implementations | WP1 kernel implementation; `HookKernel` itself is unchanged | t1-smtp (sessions call the kernel), haraka |
| 2026-11-28 | config (`snapshot.ts`) | `LoadOptions.defaultsDir`: the plugin's own config dir, merged under the install's file key by key | "plugin defaults + install overrides" needs a second directory per load | plugin loader, haraka |
| 2026-11-28 | config | Added `createConfigLoader` (a `ConfigLoaderFactory` with an optional third `seams` argument: env, clock), `envName`, `parseIni`, `parseList` | WP1 loader implementation | haraka, legacy |
| 2026-11-28 | core | Added the plugin loader: `parsePluginsFile` (v3 lines plus `[listener:]`/`[tenant:]`/`[sender:]`/`[domain:]`/`[account:]` sections, `on_error`/`timeout_ms` args), `resolvePlugin`, `loadPlugins` with `config` and `legacy` callbacks | WP1 plugin loader | haraka |
| 2026-11-28 | config | Added `pluginConfig` (loader callback: schema'd file plus the ini `[policy]` rules) and `followConfig`; ini `[policy]` lines parse `finding=value = action` keys | 00 §4.2 policy ini form | haraka |
| 2026-11-28 | legacy | `LegacyHookTarget` gained `constructor: { name }` (plugins.js identifies a Connection by it); the runner class is `HookRunner implements LegacyHookRunner`; `LegacyRunnerOptions` fields are optional in its constructor | needed by the port | haraka, testing |
Every change to a WP0 interface after the freeze: date, package, change, why, who is affected.

| 2026-11-28 | store | `BlobStore.sweep(referenced, { graceMs }, signal)` added (required) | GC must be safe against appends in flight: a blob commits before the row that references it, and a deduplicated commit (`created: false`) of bytes no row references yet must not be swept. `StoreService.gc` marks, the blob store sweeps by age | every `BlobStore` driver (blob-fs, blob-s3, memory) |
| 2026-11-28 | store | `BlobRange.encoding?: string` added | `openPart` with `decode: true` (BINARY[], RFC 3516) needs the part's Content-Transfer-Encoding; `resolvePart` sets it | imap session (BINARY), anyone building a `BlobRange` by hand |
| 2026-11-28 | store | TSDoc only: `AccountDriver.expunge` removes `\Deleted` messages within `uids` | the WP0 text did not say; RFC 9051 EXPUNGE and RFC 4315 UID EXPUNGE semantics | drivers (all follow it), imap session |
| 2026-11-29 | config | `LoaderSeams.watch` (`WatchDir`, default `fsWatchDir`): an injectable directory watcher | deterministic tests of debounce, close and watch failures; the old tests depended on fs.watch timing under load | none |
