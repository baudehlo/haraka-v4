# STATUS (workspace setup, 2026-11-28)

## Done

All gates run from `npm run ci` and pass on `main` (Node 24.22.1, macOS). Everything added is under the gate itself:
`tools` 99.6/98.2/100, `bench` 99.9/95.6/100, `conformance` 99.8/95.4/98.7 (lines/branches/functions).

1. Workspace: npm workspaces, erasable-TS check config, per-package build config, ESLint + Prettier, family script
   names. Type stripping through workspace symlinks verified by test (docs/dev/README.md).
2. Coverage gate: `coverage.config.json`, per-group 95%, 100% list on the WP0 layout, import-all test, ignore/WHY scan.
3. Licence gate: allow-list, dev-only list, exceptions file, licence record that catches new packages and licence
   changes. 105 packages today, all MIT/Apache-2.0/BSD/ISC/BlueOak; none needed an exception.
4. Log-ID harness `tools/log-ids` with a self-test that plants each way a line can lose its ID.
5. Benchmarks: generator, scenario runner, pinned Haraka 3.4.2 baseline, ratio and regression report, mitata suite.
6. Conformance: crash loop, IMAP ledger, model scaffolding, imaptest runner, Dovecot differential replay. Docker runs
   proved against Dovecot 2.4 (below).
7. `.github/workflows/ci.yml`: `npm run ci` on 24.12.0, 24, 26 and 27-nightly (allowed to fail); perf and imaptest jobs.
8. `AGENTS.md` (family file + v4 rules), `CLAUDE.md`, `CHANGELOG.md`.

## Results

**Haraka v3.4.2 baseline** (`docs/dev/bench-v3-baseline-2026-11-28.json`): Apple M4 Pro, 12 cores, 24 GB, macOS 27.2,
Node 24.22.1, one worker, `log.ini level=warn`. **The machine was busy: 1-minute load 15 → 51 during the run** (other
agents), so absolutes are noisy; an earlier short run at load 5.9 gave 5,894 msg/s and 0.197 ms/msg for 2k lockstep.

| scenario                   | msg/s | CPU ms/msg | p99 ms | KB/conn | load |
| -------------------------- | ----- | ---------- | ------ | ------- | ---- |
| 2k lockstep c50            | 3,009 | 0.238      | 72.9   |         | 15.5 |
| 2k pipelined c50           | 6,165 | 0.175      | 11.6   |         | 21.5 |
| 2k 1 msg/session c50       | 1,488 | 0.435      | 40.0   |         | 27.8 |
| 100 KB c50                 | 1,478 | 0.787      | 70.0   |         | 35.2 |
| 5 MB c10                   | 27.5  | 32.6       | 650    |         | 36.4 |
| STARTTLS 1 msg/session c50 | 490   | 1.263      | 61.0   |         | 49.5 |
| 5,000 idle sessions        |       |            |        | 17.7    | 49.3 |
| 2k c50, 50 no-op plugins   | 2,665 | 0.358      | 71.5   |         | 51.0 |
| 2k c50, realistic set      | 1,826 | 0.650      | 41.2   |         | 44.5 |

05 measured 0.173 ms/msg (2k) and 18 KB/conn; the pipelined and idle rows agree. v4 rows report "not built yet".

**Conformance harness against Dovecot 2.4 (black box):** imaptest compliance 74 groups, 0 failed, 6 skipped;
base 0/460, extensions 0/329 (the trial build's Dovecot numbers). Stress 10 clients × 10 s: 0 errors. Differential
replay Dovecot vs Dovecot (two users, 180 messages, 87 commands): 0 differences. Containers removed after the run.

**Mutation checks of the oracles** (test/support/mini-imap.ts): ack-before-write caught by the crash loop within 40
kills; UID reuse caught by the model test; reordered FETCH items caught by the differential replay.

## Gaps

- TypeScript is 6.0.3, not 7.0.2, until typescript-eslint supports TS 7 (7.1). WP0 checked with 7.0.2; its 69 files
  also pass this repo's stricter config under 6.0.3. ESLint has not been run over WP0's files (they live on `wp0`).
- WP0's package.json requests (`docs/wp0/requests.md` on `wp0`: workspace dependencies) are not applied; apply them
  when merging. Cross-package imports will then need the build exports conditions noted in docs/dev/README.md.
- Per-PR rule "coverage of touched files may not drop" (00 §3.2.13) is not implemented (needs a base lcov in CI).
- Mutation testing (Stryker) and the parser fuzzer are not set up.
- Bench: no `taskset` core pinning, no `--cpu-prof` on regression, no trend page, no stored baseline for the 5%
  regression check in CI; the hosted runner in ci.yml is a placeholder for the pinned runner 05 §8.4 asks for.
- Conformance: no schema-upgrade or backup round-trip parts of the driver kit (08 §6.1) yet; they need the store.
  The crash runner's verify step takes any command; `haraka store verify` does not exist yet. The Mox mbox corpus is
  not fetched by the diff runner (pass `--mbox`).
- The log-ID harness is not yet bound to the real logger and `diagnostics_channel` names; it runs on its own
  self-test until WP9's session tests use it.
- The CI workflow has never run (no remote).
- Docker images `dovecot/dovecot` and `dovecot/imaptest` were removed after the proof to save disk; CI pulls them.
