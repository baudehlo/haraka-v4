# Requests for shared files (t1-kernel)

- `tools/coverage/gate.ts`, `lcov.ts`, `run.ts` (from main 981c1d4) fail `npm run format:check`; `npm run format`
  fixes them. Until then `npm run ci` stops at format:check in every worktree.
- CHANGELOG.md, under the unreleased section:
  - `feat(core): hook kernel with checks, policy, deny`
  - `feat(core): config/plugins parser, plugin loader`
  - `feat(config): loader with refs, env, reload, watch`
  - `feat(legacy): production v3 hook runner and compat`
  - `feat(legacy): run v3 plugins as kernel definitions`
  - `feat(testing): v4 haraka-test-fixtures, native kit`
  - `perf(bench): kernel micro-benchmarks`
- Root package.json: optional `"bench:kernel": "node bench/kernel/kernel.bench.ts"`.
- Dependencies added (lockfile regenerated at merge): `@haraka/config` → `yaml`; `@haraka/legacy` →
  `@haraka/email-address`, `haraka-config`, `haraka-constants`, `haraka-email-message`, `haraka-notes`,
  `haraka-results`, `haraka-utils`, `ipaddr.js`; `@haraka/testing` → `@haraka/core`, `@haraka/legacy`, and the same
  v3 libraries it imports. All recorded by `npm run licences:update`.
