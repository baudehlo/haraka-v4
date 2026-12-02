# x-v3doc STATUS

Branch `x-v3doc`. Owns `packages/kernel/haraka/internals-v3-to-v4.md`, `packages/kernel/haraka/v3-to-v4.md` and the links to them.

## Done

- `packages/kernel/haraka/internals-v3-to-v4.md`: where things live (v3 file → v4 file, sizes), reading order, the SMTP
  server path (process, sockets/TLS, engine, session, hook model, v3 plugins, config/logging, body, queueing, inject
  paths), outbound (attempt flow, v3 piece by piece, `outbound.ini` keys, hooks, the terminal-event rule, queue store,
  admin API, performance), what v3 had that v4 does not.
- Every `packages/`, `docs/`, `conformance/`, `bench/` path and every v4 name in the file was checked to exist; v3 line
  numbers were read from the v3.4.2 tree.
- The upgrade guide moved to `packages/kernel/haraka/v3-to-v4.md`; links fixed in README.md, docs/guide/README.md,
  docs/overnight/REPORT.md, docs/x-parity/{STATUS,parity}.md, packages/kernel/haraka/README.md, packages/kernel/legacy/README.md.

## Found while mapping (not fixed; outside this task's ownership)

1. A v3 plugin that registers an outbound hook (`get_mx`, `send_email`, `deferred`, `bounce`, `delivered`) crashes in
   `legacyPluginDefinition` (packages/kernel/haraka/src/legacy/plugins.ts): a delivery context has no compat object, and
   `paramsFor` reads `conn.transaction` of `undefined`. On `get_mx`/`send_email` every delivery then defers with 451.
   Reproduced with a one-method plugin calling `def.hooks.get_mx({ session: null, server: null, delivery: {} }, 'example.com')`.
   `LegacyHMailItem` exists only as a type.
2. `pre_send_trans_email` is declared in the hook table and never run.
3. `tls_cert`, `body_filter` and `rcpt_rewrite` are declared and not run (already listed in packages/kernel/haraka/README.md).

## Re-check

```sh
git grep -n 'upgrading-from-v3'      # expect only docs/x-v3doc
```
