# s-server requests for shared root files

## CHANGELOG.md (Unreleased)

- feat(haraka): createServer, SMTP session on kernel
- feat(haraka): v3 plugins on a compat view of v4
- feat(haraka): haraka CLI, supervisor, drain
- feat(haraka): shared HTTP listener, admin API
- feat(haraka): Prometheus metrics from channels
- feat(queue): filesystem queue store, v3 queue in place
- feat(deliver): local delivery step, LMTP in and out
- feat(haraka): queue, deliver, outbound composed
- test(conformance): crash injection, queue kit

## package.json (root scripts)

- `"dev:suite": "node packages/kernel/haraka/src/cli.ts -c examples/suite"` — SMTP 21025/21587/21465, LMTP 21024, HTTP
  (JMAP, admin) 21080; data under `.work/suite`.
- `"conformance:server-crash": "node conformance/server/crash.ts"`
- `"bench:v4": "node bench/v4-setup.ts && node bench/v4-run.ts"` (after `npm run bench:setup`)

## tsconfig.json

- add `"examples/**/*.ts"` to `include`, so examples/suite/dev-directory.ts is type-checked.

## bench/lib/targets.ts

- `v4Target` can point at `bench/lib/v4.ts` (`export { v4Target } from './v4.ts'`, called as `v4Target()`); until
  then `node bench/v4-run.ts` runs the bench with it.
