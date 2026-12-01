# x-flaky2 requests to other owners

| # | To | Request | Why |
| --- | --- | --- | --- |
| R1 | parent (`CHANGELOG.md`) | `fix(haraka): hold SIGHUP until a worker is ready`, `test: fix four tests that failed under load` | changes relative to main |
| R2 | s-imap (owner of `packages/imap/src/session`) | IDLE start: after `#idle` is set, run `#idleUpdate` when `#dirty` is already true | a change committed during IDLE's initial sync is otherwise reported only with the next one (STATUS, "Seen, not mine") |
