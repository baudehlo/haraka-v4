# p-perf requests (shared root files)

1. Root `package.json` scripts: add `"bench:suite": "node bench/suite.ts"` (the one-command v3/v4 comparison,
   bench/README.md). Until then: `node bench/suite.ts`.
2. CHANGELOG.md entries (p-perf3):
   - `perf(haraka): cap worker young generation`
   - `perf(haraka): load mailauth only when used`
   - `fix(outbound): clear attempt deadline timer`
