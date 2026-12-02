# x-workers requests

## CHANGELOG.md

- fix(haraka): bind HTTP and ACME listeners in every worker
- fix(haraka): share store processes across workers
- fix(store): retry SQLITE_BUSY when opening WAL files
- fix(auth): tolerate concurrent directory bootstrap
- fix(outbound): apply enabled=false on reload
- perf(queue): partition the FS queue per worker
- fix(auth): wait for a concurrent directory seed
- perf(queue): re-read a lost claim, not the queue
