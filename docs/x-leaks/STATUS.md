# x-leaks status

Done: swept all 456 test files without `--test-force-exit`, fixed every handle and lingering-timer leak at its shared
choke point, verified 456/456 files exit cleanly twice in a row under load (0 leaks, 0 lingers >= 500 ms), and removed
`--test-force-exit` from `tools/coverage/run.ts`.

## Sweep numbers

| Run | Scope | Exit clean | Flagged (>= 500 ms linger or hang) | Wall time (concurrency 6) |
| --- | --- | --- | --- | --- |
| Baseline | 456 test files | 433 / 456 | 23 (2 infinite hangs, 21 lingers 0.9 s–29.7 s) | 143 s |
| Post-fix pass 1 | 456 test files | 456 / 456 | 0 (max linger 393 ms) | 116 s |
| Post-fix pass 2 | 456 test files | 456 / 456 | 0 (max linger 389 ms) | 113 s |

## Leaks found and fixed

| # | Leak class | Kind | Handle / resource | Choke-point fix | Affected test files |
| --- | --- | --- | --- | --- | --- |
| 1 | FTS5 search process spawned after `close()` + forward closer order + IPC `EPIPE` | Production | `ChildProcess`, IPC `PipeWrap` | Added `closed` guard in `packages/storage/search-fts5/src/process.ts`; guarded disconnected IPC replies in `packages/storage/search-fts5/src/host.ts`; added `service.close()` closer and reversed closer teardown order in `packages/kernel/haraka/src/store-service.ts` | `packages/services/admin-ui/test/sharing.test.ts` (35% infinite hang, 0/30 after fix) |
| 2 | v3 plugin `exports.shutdown` never called on server close | Production | `Timeout` (`setInterval` in `process_title.js`) | Registered `plugin.shutdown` via `setup(api) { api.onShutdown(...) }` in `packages/kernel/haraka/src/legacy/plugins.ts` | `packages/kernel/legacy/test/parity.test.ts` (infinite hang -> 3.9 s, 13 ms linger) |
| 3 | `haraka-config` ref'd 5 s debounce timer on temp dir removal / shutdown | Production + external dep | `Timeout` (`haraka-config/lib/watch.js` `debounce`), `FSWatcher` | Tracked watched configs in `packages/kernel/legacy/src/config-memo.ts` and exported `stopLegacyConfigWatchers(dir?)`; passed `{ no_watch: true }` in `v3Timeout` (`packages/kernel/legacy/src/plugin.ts`); called `stopLegacyConfigWatchers(configDir)` in `packages/kernel/haraka/src/create-server.ts` `server.close()` and in `plugin.test.ts` / `config-memo.test.ts` teardown | 9 files (~5 s linger -> ~11–35 ms): `haraka/test/{crash,legacy,legacy-outbound,v3-cli,cli-test}.test.ts`, `legacy/test/{plugin,parity}.test.ts`, `plugin-bundled/test/{lmtp,smtp-forward,smtp-proxy}.test.ts` |
| 4 | Outer `DecidePhase` timeout/abort left inner `deny` `DecidePhase` running | Production | `Timeout` (30 s deadline timer in `DecidePhase.arm`) | Returned `{ promise, phase }` from `Kernel.#deny`, tracked `denyPhase` on `DecidePhase`, aborted it in `DecidePhase.close()`, and iterated live `Set` in `Kernel.abort` (`packages/kernel/core/src/kernel/{index,phase}.ts`) | `packages/kernel/core/test/kernel.test.ts` (30.8 s / 29.7 s linger -> 1.15 s / 9 ms linger) |
| 5 | Implicit TLS handshake timer leaked when peer closed before `secure` event | Production | `Timeout` (`handshakeTimeoutMs`, 10 s default) + connection cap slot | Added `secure.once('close', onClose)` with shared listener/timer cleanup in `upgrade()` (`packages/protocols/wire/src/socket-driver.ts`) | `packages/kernel/haraka/test/certs-operator.test.ts` (10.4 s -> 0.59 s), `packages/protocols/wire/test/driver.test.ts` (4.5 s / 929 ms linger -> 3.66 s / 11 ms linger) |
| 6 | MTA Hooks `spawnScanner().ready()` kept polling after `stop()` + spawn `'error'` hung `stop()` | Production | `Timeout` (50 ms loop up to 10 s), unix `PipeWrap`, `ChildProcess` | Aborted `ready()` on `stop()` and caller `AbortSignal`; cleared `child` on spawn `'error'` and guarded `c.pid`/`exitCode` in `stop()`; forwarded `signal` and awaited `child.stop()` in `plugins/external/src/mtahooks/{runner,scanner,transport}.ts` | `plugins/external/test/mtahooks.test.ts` (12.3 s / 9.1 s linger -> 3.17 s / 0 ms linger) |
| 7 | `Promise.race` with `timers/promises` `sleep(2000)` never aborted | Shared harness | `Timeout` (2 s settle timer) | Passed `AbortController` signal to `sleep()` and aborted in `finally` (`conformance/crash/loop.ts`) | 7 files (~2 s linger -> ~10 ms): `queue/test/crash.test.ts`, `store-sqlite/test/{crash,groupware-crash}.test.ts`, `store-postgres/test/{crash,groupware-crash}.test.ts`, `blob-pack/test/store-crash.test.ts`, `test/conformance/crash.test.ts` |
| 8 | Uncleared 15 s `setTimeout` in `Promise.race` | Test | `Timeout` (15 s) | Cleared timeout in `.finally()` (`packages/services/webmail/test/calendar-model.test.ts`) | `packages/services/webmail/test/calendar-model.test.ts` (15.8 s / 11.1 s linger -> 4.0 s / 17 ms linger) |
| 9 | ACME challenge HTTP responder `close()` omitted `closeAllConnections()` | Production hygiene | HTTP keep-alive `TCPSocketWrap` | Added `server.closeAllConnections()` in `packages/services/onboard/src/responder-listener.ts` | Preventive (matches `packages/kernel/haraka/src/http.ts`) |

## Re-run commands

- Full CI (now runs coverage tests without `--test-force-exit`): `npm run ci`
- Single file without `--test-force-exit`: `timeout 30 node --import ./tools/coverage/blocking-stdio.ts --test <file>`
