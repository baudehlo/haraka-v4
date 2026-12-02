# x-workers status

Multi-process safety for `smtp.ini nodes > 0` (found by p-perf on EC2 Linux), and `outbound.ini enabled` on reload.

## Done

| Bug | Cause | Fix | Test |
| --- | --- | --- | --- |
| Every worker after the first died with EADDRINUSE on the HTTP port (Linux, `http.ini enabled=true`) | `startHttp` (and the onboard ACME responder) called `server.listen` without SO_REUSEPORT; only the wire driver's listeners set it | One choke point: `@haraka/wire` `listenTcp`, reusePort from `HARAKA_REUSEPORT` (XW1) | `workers-linux.test.ts`, `listen-tcp.test.ts` (any other TCP `.listen(` fails it) |
| Each worker started its own store processes on the same unix sockets | No owner above the workers | The supervisor runs them once (`startSharedStore`), workers connect (XW2) | `workers-linux.test.ts` (2 store processes for 2 workers), `store-service.test.ts` |
| IMAP IDLE/JMAP push on one worker missed mail another worker stored | `in-process` notifier per worker | The supervisor runs the IPC notifier hub; workers are its clients (XW2) | `workers-linux.test.ts` IDLE on both workers (fails without the hub), `store-service.test.ts` |
| Boot "database is locked" in `directory.sqlite` | SQLite returns SQLITE_BUSY at once during another process's WAL switch, without the busy handler | `busy_timeout` first, then `retryBusy` (now in `@haraka/core`) for directory, share index, account files, FTS5 index (XW4) | `auth/test/sqlite-open-race.test.ts` (8 processes, fails before) |
| A worker died with "admin@suite.test is another principal's address" | Two workers bootstrapped the empty directory together | The first to create a principal seeds; the other logs and continues (XW5) | `auth/test/service.test.ts` |
| `outbound.ini [main] enabled=false` reloaded but delivery continued | `enabled` was read only in `start()` | Reloads start or stop the runner; `stop()` stops leasing, attempts in flight finish | `outbound/test/service.test.ts` |
| `driver = memory` or `[processes] count = 0` with `nodes > 0` | Each worker would hold a private store | Refused at start (XW3) | `store-service.test.ts` |

The Linux container test (`node:24.22.1-bookworm-slim`, `--network none`, nodes=2, examples/suite services, store
processes count=2): SMTP mx/submission/submissions, LMTP, IMAP/IMAPS, POP3/POP3S, ManageSieve and HTTP (JMAP session,
autoconfig, admin livez, MCP metadata) answer real commands 6 rounds from both workers; every worker holds a listening
socket on every port (/proc); after SIGKILL of worker 1 the other serves every protocol, worker 1 is restarted and
binds every port again; 13 messages sent through mx are in one INBOX; IDLE sessions on both workers see a new message.
About 9 s.

Re-run: `node --test packages/haraka/test/workers-linux.test.ts` (`X_WORKERS_KEEP=1` prints the container log).

## Gaps

- With `nodes > 0` each worker still runs its own FTS5 search process (`search = fts5`; indexing is compare-and-set
  across processes), KV, bans and metrics.
- macOS: node:cluster shares the listen sockets, so the EADDRINUSE class does not show there; the shared store and
  notifier run on macOS in `store-service.test.ts` and `cli.test.ts`.
- The webmail and admin UIs are not built in the read-only container mount; their mounts are not probed there.
