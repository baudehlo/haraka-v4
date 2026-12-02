# x-workers requests

## CHANGELOG.md

- fix(haraka): bind HTTP and ACME listeners in every worker
- fix(haraka): share store processes across workers
- fix(store): retry SQLITE_BUSY when opening WAL files
- fix(auth): tolerate concurrent directory bootstrap
- fix(outbound): apply enabled=false on reload
