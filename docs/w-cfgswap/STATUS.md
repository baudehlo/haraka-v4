# w-cfgswap STATUS

v4 reads its config through upstream `@haraka/config/schema` (`@haraka/config` ^2.1.0, N44); `packages/kernel/settings`
is deleted. `@haraka/legacy` already used `@haraka/config` 2.x for v3 plugins (N37), so there is one config package.

## Gaps against `@haraka/settings`

v4's settings test suite ran against the upstream module with only its imports changed. API, types (`Infer`,
`ConfigSchema`, `LoaderSeams`, `WatchDir`, ...), `ConfigError` (`instanceof HarakaError` through N35's
`Symbol.hasInstance`), the logger, env overrides, refs, watch and poll, the objects source and `toJSONSchema()` match.
The differences:

- `email` field: a `user@domain` regex instead of `@haraka/email-address`. Not shimmed: its one user is auth.ini
  `[bootstrap] operator`. The upstream fix is committed on a branch, unpushed (requests.md).
- Parsed ini, json and yaml objects have a null prototype; json and yaml `__proto__`, `constructor` and `prototype`
  keys are `CONFIG_PARSE`; a UTF-8 BOM is stripped; `.pem` and `.bin` default to `binary`. No v4 caller depends on
  the old behaviour.

## Moved tests

- `test/security/guards.test.ts` checks config prototype pollution through `createConfigLoader` (refs, env override
  merge and `setPath`) instead of importing the deleted `resolve.ts`.
- Library tests (loader, schema, watch, `ConfigError`) are upstream's (`test/schema/` in haraka-config). v4's use of
  `ConfigError` stays in `packages/kernel/haraka/test/config-error.test.ts`.
