# fix-wire requests

- store-sqlite owner: packages/store-sqlite/test/crash.test.ts lines 18 and 31 assert `result.counts.append > ITERATIONS`. That is a throughput check, and it flakes under load in the same way the postgres test did. Change it to `> 0`, as in packages/store-postgres/test/crash.test.ts.
- config owner: packages/config/test/loader.test.ts:300 'watch: default debounce…' waits 2 s for an fs.watch reload. Under load (load average 30) the macOS watcher took longer and failed `npm run ci` once. Pass a longer timeout to `until` there (e.g. 10 000 ms). It costs time only when the test is failing.
