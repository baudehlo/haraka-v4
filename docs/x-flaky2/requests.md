# x-flaky2 requests to other owners

| # | To | Request | Why |
| --- | --- | --- | --- |
| R1 | parent (`CHANGELOG.md`) | `fix(haraka): hold SIGHUP until a worker is ready`, `test: fix four tests that failed under load`, `fix(imap,jmap): subscribe before reading state` | changes relative to main |
| R2 | (done by x-flaky2 at the parent's request) | IDLE start lost wake-up, and the same gap elsewhere | STATUS, "Changes missed while a session starts following them" |
