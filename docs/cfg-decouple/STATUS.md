# cfg-decouple: status

Done. `@haraka/config` depends on no `@haraka/*` package (decision N35):

- Standard Schema types from `@standard-schema/spec` 1.1.0 (MIT); `@haraka/core` re-exports them.
- `ConfigError` extends `Error` with `code`, `temporary`, `issues`; `instanceof HarakaError` accepts any Error with a
  string `code` and a boolean `temporary`. `haraka/test/config-error.test.ts` pins boot and `config check`.
- `pluginConfig`/`followConfig` moved to `packages/kernel/haraka/src/plugin-config.ts` (internal, not exported).
- The loader takes a `ConfigLogger` (`child`, `info`, `warn`, `error`).
