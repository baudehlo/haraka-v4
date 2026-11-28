# WP0 interface changes

Each row: date, package, change, why, who is affected.

| Date | Package | Change | Why | Affected |
| --- | --- | --- | --- | --- |
| 2026-11-28 | core (`plugin.ts`) | `CheckDefinition.when` predicate is typed through a method signature (`WhenPredicate<Ctx>`), so its parameter is bivariant | A check with a typed `when` predicate did not fit `AnyPluginDefinition` (function-typed properties are contravariant), so the loader could not hold it | none: same accepted values |
| 2026-11-28 | core | Added runtime exports: `createKernel`/`Kernel` (`abort`, `sameChains` beyond `HookKernel`), `HookTable`/`HookInfo`, `serverContext`/`sessionContext`/`transactionContext`, `resolveScope`, `compileRule`, logger/notes/results/services implementations | WP1 kernel implementation; `HookKernel` itself is unchanged | t1-smtp (sessions call the kernel), haraka |
| 2026-11-28 | config (`snapshot.ts`) | `LoadOptions.defaultsDir`: the plugin's own config dir, merged under the install's file key by key | "plugin defaults + install overrides" needs a second directory per load | plugin loader, haraka |
| 2026-11-28 | config | Added `createConfigLoader` (a `ConfigLoaderFactory` with an optional third `seams` argument: env, clock), `envName`, `parseIni`, `parseList` | WP1 loader implementation | haraka, legacy |
| 2026-11-28 | core | Added the plugin loader: `parsePluginsFile` (v3 lines plus `[listener:]`/`[tenant:]`/`[sender:]`/`[domain:]`/`[account:]` sections, `on_error`/`timeout_ms` args), `resolvePlugin`, `loadPlugins` with `config` and `legacy` callbacks | WP1 plugin loader | haraka |
| 2026-11-28 | config | Added `pluginConfig` (loader callback: schema'd file plus the ini `[policy]` rules) and `followConfig`; ini `[policy]` lines parse `finding=value = action` keys | 00 §4.2 policy ini form | haraka |
| 2026-11-28 | legacy | `LegacyHookTarget` gained `constructor: { name }` (plugins.js identifies a Connection by it); the runner class is `HookRunner implements LegacyHookRunner`; `LegacyRunnerOptions` fields are optional in its constructor | needed by the port | haraka, testing |
