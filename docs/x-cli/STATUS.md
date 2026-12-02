# x-cli STATUS

Branch `x-cli`. Owns `packages/kernel/haraka` (`src/cli-plugin.ts`, `src/cli-runner.ts`, `src/v3-cli.ts`, minimal
wiring in `src/cli.ts`, `test/cli-plugin.test.ts`, `test/cli-test.test.ts`, `README.md`, `v3-to-v4.md`),
`docs/x-parity/parity.md` (`-p` and `-t` rows), and `docs/x-cli/**`.

Decisions: [DECISIONS.md](DECISIONS.md). Changelog requests: [requests.md](requests.md).

## Done

- `haraka -p <name>` / `--plugin <name>` (`packages/kernel/haraka/src/cli-plugin.ts`):
  - Scaffolds a v4 native TypeScript `definePlugin` with config schema (`plugins/<name>.ts`), working `node:test`
    suite (`test/<name>.test.ts`), and docs (`docs/plugins/<name>.md`).
  - `--check` generates a v4 `defineCheck` template with findings and `[policy]` defaults.
  - `--legacy` generates a v3-style CommonJS plugin (`exports.register` + `this.register_hook`) with sanitized
    loader identifiers, test file, and docs.
  - Validates plugin names (rejects empty names, `/`, `\`, `..`, control characters, leading/trailing dots).
  - Refuses to overwrite existing files unless `-f`/`--force` is passed.
  - Respects `-c` / `--configs <dir>` (including `<dir>/config`) or `.`.
- `haraka -t <plugin|all>` / `--test <plugin|all>` (`packages/kernel/haraka/src/cli-runner.ts`):
  - Runs one plugin, a list of plugins, or `all` from `config/plugins` against a simulated in-process SMTP
    transaction via `createServer` + `server.inject` (supports both v4 native plugins/checks and v3 legacy plugins).
  - Supports `--ip`, `--helo`, `--ehlo`, `--envfrom`, `--envrcpt` (repeatable or comma-separated), `--message`
    (file path or `-` for stdin; default RFC 5322 message if omitted), `--set-relay`, `--skip-deny`,
    `--skip-plugins` (repeatable or comma-separated), `--dump-mime` (parsed via `@haraka/message-index`),
    `--dump-stream`, `-c`/`--configs <dir>`, `--showformat <text|json>`, and `--json`.
  - Reports per-phase SMTP replies, hooks executed with timings, decisions/policy rules, plugin errors, session
    and transaction results/findings, and notes.
- Minimal `cli.ts` wiring via `v3.dispatch` in `v3-cli.ts` and updated `--help` usage.
- Updated `docs/x-parity/parity.md`, `packages/kernel/haraka/README.md`, and `packages/kernel/haraka/v3-to-v4.md`.
- Tests: `packages/kernel/haraka/test/cli-plugin.test.ts` (6 tests) and `packages/kernel/haraka/test/cli-test.test.ts`
  (8 tests), all passing.

## Gaps

- None.

## Re-run commands

```sh
node --test packages/kernel/haraka/test/cli-plugin.test.ts packages/kernel/haraka/test/cli-test.test.ts packages/kernel/haraka/test/v3-cli.test.ts packages/kernel/haraka/test/cli.test.ts
npm run ci
```
