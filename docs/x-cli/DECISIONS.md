# x-cli Decisions

## D1. Native TypeScript default for `haraka -p <name>` with `--check` and `--legacy`

**Decision:** `haraka -p <name>` defaults to scaffolding a v4 native TypeScript plugin (`plugins/<name>.ts`,
`test/<name>.test.ts`, `docs/plugins/<name>.md`) using `definePlugin` and a typed config schema (`<name>.ini`).
`--check` generates a v4 `defineCheck` template with findings and `[policy]` defaults. `--legacy` generates a
v3-style CommonJS plugin (`plugins/<name>.js`, `test/<name>.test.js`, `docs/plugins/<name>.md`) using
`exports.register` and `this.register_hook`.

**Why:** `@haraka/core`'s `resolvePlugin` loads `plugins/<name>.ts` directly via Node type stripping, so a
scaffolded plugin works immediately with `haraka -c <dir>` and `haraka -t <name> -c <dir>` with no build step.
Putting tests in `test/<name>.test.{ts,js}` and docs in `docs/plugins/<name>.md` matches v3's install layout
and prevents test files from being picked up as plugins.

**Alternative:** Generating a standalone npm package folder (`plugins/<name>/package.json` + `index.ts`). Rejected
because `@haraka/core` resolves local plugins as `plugins/<name>.{ts,mjs,js}` files rather than directories.

**How to change:** Update the file list and templates in `packages/kernel/haraka/src/cli-plugin.ts`.

## D2. Strict plugin name validation and overwrite refusal

**Decision:** `validatePluginName` rejects empty names, `/` and `\`, `..`, ASCII control characters (`< 0x20` and
`0x7f`), leading/trailing dots, and characters outside `[A-Za-z0-9._-]`. Existing files abort with exit code 1
unless `-f`/`--force` is passed.

**Why:** Prevents path traversal outside `<dir>/plugins` and avoids accidentally clobbering edited plugins, tests, or
docs. Allows standard Haraka names with dots, underscores, and hyphens (`data.my_check`, `my-plugin`), sanitizing
non-identifier characters in legacy JS function names (`exports.load_<ident>_ini`).

**Alternative:** Allowing `/` for subdirectory plugins like `queue/my_queue`. Rejected per task specification to
block path separators and keep name validation unambiguous.

**How to change:** Relax `validatePluginName` in `packages/kernel/haraka/src/cli-plugin.ts` if subdirectory
scaffolding is later desired.

## D3. In-process `haraka -t` using `createServer` + `server.inject` over a temporary config overlay

**Decision:** `haraka -t <plugin|all>` builds a temporary config overlay directory that symlinks the install's
`plugins/`, `node_modules/`, `package.json`, and plugin config files while pinning `services` to `smtp`, disabling
HTTP (`http.ini enabled=false`), setting `nodes=0` and `tls=none` on listeners, and wrapping the selected plugins
with two in-memory harness plugins (`__haraka_test_before` and `__haraka_test_after`). It drives a real SMTP
transaction over `server.inject` without opening any TCP/HTTP sockets, and subscribes to `haraka:hook`,
`haraka:decision`, and `haraka:plugin:error` diagnostics channels.

**Why:** Runs both v4 native plugins/checks and v3 legacy plugins through the exact production kernel and SMTP engine,
never mutates the user's config or queue directory, never starts unrelated services (`store`, `imap`, `outbound`),
never binds ports, and restores `process.env.HARAKA` / `HARAKA_TEST_ROOT` cleanly.

**Alternative:** Instantiating `Kernel` directly without `createServer` or opening an ephemeral TCP listener.
Direct `Kernel` calls would diverge from real SMTP reply mapping and legacy compat wiring; TCP sockets are slower
and unnecessary when `server.inject` runs the same `SessionDriver`.

**How to change:** Replace the overlay/inject runner in `packages/kernel/haraka/src/cli-runner.ts`.

## D4. Exit codes for `haraka -t`

**Decision:** Exit `0` when the simulated transaction completes (whether the tested plugin accepted, rejected, or
tempfailed the message); exit `1` on fatal errors (unreadable `--message` file, unknown plugin, plugin load/boot
failure); exit `2` on invalid CLI arguments or unknown `--showformat`.

**Why:** Matches v3 `bin/haraka -t` convention: observing a plugin reject spam during `-t` is a successful test run,
not a CLI failure. Machine callers that assert a verdict inspect `--json` / `--showformat json` (`report.outcome`).

**Alternative:** Exiting non-zero on SMTP 4xx/5xx verdicts. Rejected because testing rejection plugins is the primary
use case for `haraka -t`.

**How to change:** Map `report.outcome !== 'accepted'` to a non-zero exit code in `runPluginTest` in
`packages/kernel/haraka/src/cli-runner.ts`.

## D5. Minimal `cli.ts` dispatch through `v3-cli.ts`

**Decision:** `v3-cli.ts` exports `dispatch(argv, io)` which detects `-p`/`--plugin` and `-t`/`--test` (skipping
values consumed by value flags like `-c <dir>`) and hands off to `cli-plugin.ts` or `cli-runner.ts`. `cli.ts` calls
`v3.dispatch(argv, io)` in two lines and keeps its own `parseArgs` unchanged.

**Why:** Keeps `cli.ts` edits minimal for clean merges with parallel branches (`x-dist`) and lets `-p` and `-t`
parse their own rich option sets (including `--configs`, `--showformat`, `--dump-mime`, etc.) without polluting
daemon flags.

**How to change:** Merge options into `cli.ts`'s `parseArgs` if all subcommands are later unified under one parser.

## D6. File name `cli-runner.ts` for the `-t` plugin test runner

**Decision:** Place the `haraka -t` implementation in `packages/kernel/haraka/src/cli-runner.ts` rather than
`cli-test.ts`.

**Why:** Node's `node:test --experimental-test-coverage` excludes any filename matching `*-test.ts` from coverage
output, while `tools/coverage/run.ts` (`requireAll`) requires every file matching `packages/*/*/src/**/*.ts` to
appear in LCOV. Naming the file `cli-test.ts` causes the coverage gate to fail with an unmeasured source file.

**Alternative:** Adding an exclusion to `coverage.config.json`. Rejected because that would hide coverage of the
runner and violates branch ownership of root config files.

**How to change:** Rename back only if Node's test-file coverage exclusion changes.
