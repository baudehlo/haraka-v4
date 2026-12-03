# x-leaks decisions

## L1. Drop `--test-force-exit` from `tools/coverage/run.ts`, keep `npm run test:file` intact

- **Decision:** Remove `--test-force-exit` from `nodeTestArgs()` in `tools/coverage/run.ts` (and assert its absence in
  `test/tools/coverage.test.ts`), while keeping `npm run test:file` with `--test-force-exit` as documented in
  `AGENTS.md`.
- **Why:** All 456 test files exited cleanly without `--test-force-exit` across two consecutive 6-way parallel sweeps
  (912/912 runs, 0 hangs, 0 lingers >= 500 ms). Removing the flag in CI turns `npm run ci` into a regression gate that
  surfaces future handle leaks instead of hiding them, fulfilling decision N9. Keeping `--test-force-exit` on
  `npm run test:file` preserves bounded developer runs when debugging a failing test.
- **Alternative:** Keep `--test-force-exit` in `tools/coverage/run.ts` as a safety net. Rejected because it masks real
  production shutdown leaks like the six found here.
- **How to change:** Re-add `'--test-force-exit'` in `tools/coverage/run.ts` and flip the assertion in
  `test/tools/coverage.test.ts`.

## L2. Stop `haraka-config` watchers per directory in `@haraka/legacy` rather than calling `Watch.closeAll()`

- **Decision:** Track watched `Config` instances and config names in `packages/kernel/legacy/src/config-memo.ts` and
  export `stopLegacyConfigWatchers(dir?)`, called with `configDir` in `server.close()`.
- **Why:** `haraka-config`'s `Watch.closeAll()` is process-global and would disable hot-reload for sibling servers in
  the same process. Calling `config.stop_watching(name)` only for configs rooted or overridden inside `configDir` lets
  `haraka-config`'s own `prune()` close the watcher and clear its 5 s debounce timer once the last owner leaves.
- **Alternative:** Patch `node_modules/haraka-config` or call `Watch.closeAll()` on `server.close()`. Rejected:
  `node_modules` is external, and `closeAll()` breaks multi-server processes.
- **How to change:** Remove `stopLegacyConfigWatchers` once `haraka-config` unrefs its `sedation_timers` upstream.

## L3. Cancel child `deny` phase from `DecidePhase.close()`

- **Decision:** Return `{ promise, phase }` from `Kernel.#deny` when async, store `denyPhase` on the outer
  `DecidePhase`, and abort it in `DecidePhase.close()`.
- **Why:** When an outer hook phase (`rcpt`, etc.) hits its deadline or disconnects while a `deny` hook is pending,
  both the outer deadline timer and the inner `deny` phase's 30 s timer and `ctx.signal` must stop immediately.
  Iterating the live `Set` in `Kernel.abort` avoids double-aborting the inner phase with no extra branches, keeping
  100% coverage on `@haraka/core`.
- **Alternative:** Pass the outer phase's remaining deadline to `deny`. Rejected because `abort()` still needs to
  cancel the inner phase, and inheriting a deadline alone still leaks the inner timer until expiry.
- **How to change:** Change `DenyResult` and `DecidePhase.close()` in `packages/kernel/core/src/kernel/phase.ts`.
