# t1-kernel STATUS (2026-11-28)

Branch `t1-kernel`. Owns packages/kernel/core (runtime), packages/kernel/config, packages/kernel/legacy, packages/kernel/testing, bench/kernel.
Interface changes: [docs/wp0/changes.md](../wp0/changes.md). Requests for shared files: [requests.md](requests.md).

## Done

- **Hook kernel** (`packages/kernel/core/src/kernel/`, 100% covered): `createKernel` over a composed hook map plus a runtime
  `HookTable` (kind, context spec, allowed decisions, `crashCloses`, per-hook deadline).
  - decide / provide / transform / lifecycle / observe, and checks inside decide phases.
  - Chains flattened per scope (server → listener → tenant → sender → domain → account), at boot for the server
    scope and each listed listener, on first use for others, shared by scope key. `sameChains(a, b, hooks)` is the 6C
    recipient-group test (the protocol answers 452 4.5.3).
  - Sync until async: a phase returns its outcome directly when every handler returned a value, a promise otherwise.
  - One timer per phase, armed at the first async handler; re-armed only for a handler with `timeout_ms`.
    `ctx.signal` is per handler call, built on first read, aborted on its timeout (ABORT_TIMEOUT), at phase end
    (ABORT_CANCEL), by `kernel.abort(session)` (ABORT_DISCONNECT, resolves the phase at once) and by the drain signal
    (ABORT_DRAIN).
  - on_error per binding > definition > default `tempfail`: throw, rejection, timeout or invalid return → 451 4.3.0
    (421 4.3.0 + disconnect where `crashCloses`), logged at crit with the plugin as origin, counted
    (`plugin_errors_total` when a metrics service exists), published on `haraka:plugin:error`. `continue` logs and
    moves on. Observe errors are logged at error only. Lifecycle stops at the first failure and returns the
    `PluginError` (an `init_*` caller stops boot with it).
  - `decidedBy` on every decision (plugin, hook, kind, scope, reason returned/policy/error/timeout, rule, findings).
  - Checks: all of a phase start in parallel at the first check position, consumed in config order; `needs` resolved
    from the session/transaction (missing → `skip: needs <key>`), `when` object or predicate; a `when.findings` on a
    check of the same phase defers that check until the other is consumed. Policy order: ini `finding=value` rule →
    check `policy` → phase `definePolicy` hooks (see the proposal; a hook's own decision is final). Findings land in
    the results store as top-level keys and in `outcome.findings`.
  - `deny`: a refusal runs the deny chain once; `accept` drops it and resumes the chain after the refusing plugin.
  - Runtime (`packages/kernel/core/src/runtime/`): logger (text/json/logfmt sinks, every line of a stack repeats the ids,
    scoped logger via `logScope` ALS entered per phase only for chains with a legacy plugin or a plugin with `setup`),
    typed notes over the legacy object, haraka-results store, service registry with extension points.
- **Config loader** (`packages/kernel/config/src/`, 100%): ini (haraka-config dialect, `[policy]` keys `finding=value`),
  json, yaml (`yaml`, ISC), list/value/binary; plugin defaults dir merged under the install file key by key;
  `${env:}`/`${file:}` refs; env overrides `HARAKA_<FILE>__<SECTION>__<KEY>` or a field's `env`; frozen snapshots with
  sources; reload → swapped / unchanged / kept-old / restart-required (mixed: restart fields keep their old value);
  directory watches (the config dir and each `${file:}` target's dir) through an injectable `WatchDir` seam: any
  event re-reads every file held from that directory after one debounce per directory, so missing or wrong event
  names (macOS FSEvents, editor temp files and rename-replace, k8s `..data` swaps) cannot hide a change; a
  `${file:}` target is re-checked once when its watch is armed (a change between read and arm is not lost); every
  new watch is re-checked 1 s later, and a stat poll (`pollMs`, default 10 s) catches anything else: measured on this
  machine under load, FSEvents dropped 1 of 10 rename-replaces made right after `fs.watch` returned; reloads
  of one file are serialized; a failed watch is logged and closed instead of an unhandled `error`; library-mode objects (env only when enabled); `pluginConfig`
  and `followConfig` for the plugin loader. Reads are property accesses.
- **Plugin loader** (`packages/kernel/core/src/loader/`): `parsePluginsFile` (v3 lines, `[listener:]`, `[tenant:]`,
  `[sender:]`, `[domain:]`, `[account:]`, inline args, `on_error`, `timeout_ms`), `resolvePlugin` (by value,
  `plugins/<name>.ts|.mjs|.js` native vs v3 plain by `export default`, packages native vs v3), `loadPlugins`.
- **Legacy** (`packages/kernel/legacy/src/`): the trial build's runner as `HookRunner implements LegacyHookRunner` (100%):
  per-plugin on_error (default tempfail; `log` crashes stay CONT), results carry `plugin`/`method`/`failure`; the 28
  differential scenarios against v3 `plugins.js` pass with on_error=continue. Compat Connection/Transaction (getters,
  `transaction`/`body` own properties), loader (package plugins via require, plain files via the same-realm wrapper),
  address shapes, outbound shim, v3 logger with ids from `logScope` (`[boot]` outside any session instead of `[-]`).
  `legacyDefinition` + `bindCompat` run a v3 plugin as a kernel definition, interleaved with native plugins;
  `legacyDecision` maps verdicts with v3's default codes.
- **Test kit** (`packages/kernel/testing/`): `haraka-test-fixtures/` drop-in (all 1.7.2 exports) on the compat layer, with
  `HARAKA_TEST_KIT=runner` routing 3.x hooks through the production runner; `createTestKernel` native kit on the real
  kernel with in-memory sessions and a line tap for tools/log-ids.
- **Log IDs**: `assertLogIds` applied to kernel sessions (ctx.log, results errors, crashes with stacks, a scoped
  logger in an async callback; packages/kernel/testing/test/native.test.ts) and to legacy logging in all three formats,
  including v3 plugin calls without the connection, sync and from a callback, and at boot
  (packages/kernel/legacy/test/log-ids.test.ts).

## Numbers

- Org plugin suites: **40/40 green suites pass with on_error=tempfail and with on_error=continue** (1768 tests);
  no tempfail-only differences. Table: [ecosystem.md](ecosystem.md).
- Benchmarks (`node bench/kernel/kernel.bench.ts`, Node 24.22.1, Apple M4 Pro, p50, 2 runs; the first run's
  numbers were taken with the plugin suites running beside it and are not used):

  | item | measured | budget (05 §8.3) |
  | --- | --- | --- |
  | kernel sync hook, over the handler's own call | 8.9–13.0 ns | ≤ 20 ns |
  | kernel async hook, over awaiting the handler | 31–34 ns | ≤ 100 ns |
  | legacy hook through HookRunner, over the plugin's own work | 37–38 ns | ≤ 50 ns |
  | config read (snapshot property access) | 0.3 ns | ≤ 50 ns |
  | whole decide call with 10 sync hooks, over own work | 84 ns | reported |

- Coverage: the 100% list holds for kernel/hooks/decision/error-policy, config/src and legacy runner; legacy 99.85 /
  98.07 / 100, testing 100 / 99.28 / 98.82, bench 99.92 / 95.29 / 96.53. `npm run ci` passes except format:check
  on main's tools/coverage files (requests.md); every other step exits 0.

## Gaps

- The compat Connection is still the trial build's `SessionState` view, not a view over a v4 `Session`: the protocol
  must create one per session and `bindCompat` it. `legacyDecision` uses v3's default codes; the 01 §2.5 reply table
  (per-phase oddities, `loop`, `pop-recipient`) is not built (LegacyDecisionMapper unimplemented). HOOK_NEXT and the
  cross-plugin legacy `deny` detour only work inside one `HookRunner` chain, not across kernel entries.
- `connection.set('remote.ip')` does not recompute `is_private`/`is_local` (kept from the 1.7.2 kit).
- `haraka-test-fixtures/index.cjs` requires `src/` (workspace use); a published kit needs it pointed at `dist/`.
- Not built: haraka plugins audit / strict-legacy traps, external (MTA Hooks / NDJSON) checks, observe hooks after the
  reply (the kernel runs them in a microtask; the protocol calls `observe` after writing).
- A crash in a legacy hook under tempfail is logged twice (runner's v3 line and the kernel's crit line).

## Re-run

```sh
npm ci
npm run test:coverage                      # gates, incl. the 100% list
node bench/kernel/kernel.bench.ts          # budgets table
node --test packages/kernel/legacy/test/*.test.ts packages/kernel/testing/test/*.test.ts
# ecosystem, per plugin (redis plugins: redis-server --port 6390 and config/redis.ini [server] port=6390):
cp -R /Users/matt/Dev/research/haraka-v4-2026/scratch/repos/haraka-plugin-karma .work/plugins/
cd .work/plugins/haraka-plugin-karma && npm install && npm test                  # baseline
mv node_modules/haraka-test-fixtures node_modules/.htf-baseline
ln -s "$PWD/../../../packages/kernel/testing/haraka-test-fixtures" node_modules/haraka-test-fixtures
npm test                                                                         # v4 kit
HARAKA_TEST_KIT=runner HARAKA_TEST_ON_ERROR=tempfail npm test
HARAKA_TEST_KIT=runner HARAKA_TEST_ON_ERROR=continue npm test
```
