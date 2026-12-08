# @haraka/testing

The test kit, built on the real core and compat layer: `createTestKernel` for native plugins, and a drop-in
`haraka-test-fixtures` for v3 plugin suites. It runs only in tests; no server process loads it.

## What it does

- `createTestKernel`: a kernel over a hook table and plugin definitions with real chains, policy, deadlines and
  `on_error`; in-memory sessions and transactions in the core shapes; injected services (DNS, clocks, stores); every
  log line captured as JSON for `tools/log-ids`. Their results stores are haraka-results, as in production.
- `haraka-test-fixtures/`: the package `@haraka/v3-test-fixtures`, a drop-in for `haraka-test-fixtures` 1.7.2 (every
  export: `connection`, `transaction`, `plugin`, `logger`, `dns`, `helpers`, `hooks`, `assertions`, `line_socket`,
  `stub`, `util_hmailitem`, `results`) on `@haraka/legacy`'s `Connection`, `Transaction`, `Plugin` and logger. To run a
  plugin's own suite on v4, install it under the v3 name:
  `npm i -D haraka-test-fixtures@file:<v4>/packages/kernel/testing/haraka-test-fixtures` (once published,
  `haraka-test-fixtures@npm:@haraka/v3-test-fixtures`).
- `HARAKA_TEST_KIT=runner` routes each 3.x hook through the production `HookRunner`, so a throw or rejection follows
  `on_error` (`HARAKA_TEST_ON_ERROR=tempfail|continue`, default `tempfail`) as in a server.

## Public API

- `createTestKernel(options)` → `TestKernel` (`kernel`, `services`, `log`, `lines`, `session(opts?)`,
  `transaction(session, opts?)`, `sessionOf(txn)`).
- `bounded(promise, what, timeoutMs?)`, `waitFor(check, what, { timeoutMs, intervalMs }?)`,
  `waitForEvent(emitter, event, timeoutMs?)`: waits whose deadline is only the failure bound (default 15 s); a
  timeout rejects naming `what`.
- `createResultStore(log)`: a haraka-results store logging through a core `Logger`.
- `closedPort()`: a released loopback port, for connection-refused cases.
- Types: `TestKernelOptions`, `KitPlugin`, `SessionOptions`, `WaitOptions`.
- `haraka-test-fixtures/index.cjs`: the CommonJS fixtures entry.

## Configuration

None. Environment: `HARAKA_TEST_KIT`, `HARAKA_TEST_ON_ERROR`.

## Standards

The `haraka-test-fixtures` 1.7.2 API.

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/legacy`, `@haraka/wire`, `@haraka/email-address`, `@haraka/constants`, `@haraka/results`,
  `ipaddr.js`.
- Used by (tests only): `deliver`, `legacy`, `mailauth`, `outbound`, `rspamd`.

## Tests

```sh
node --test 'packages/kernel/testing/test/**/*.test.ts'
```

The org plugin suites were run against the drop-in with both `on_error` modes.

## Limits and gaps

- `haraka-test-fixtures/index.cjs` requires `src/` (workspace use); a published kit must point it at `dist/`.
