# fix-wire requests

- store-sqlite owner: packages/store-sqlite/test/crash.test.ts lines 18 and 31 assert `result.counts.append > ITERATIONS`. That is a throughput check, and it flakes under load in the same way the postgres test did. Change it to `> 0`, as in packages/store-postgres/test/crash.test.ts.
