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
| Every worker re-read the queue directory per watch batch (over 64 events), walked every entry per refresh, and raced the others to lease the same items | The FS queue in shared mode indexed everything in every worker | Each worker's queue is a partition by id hash, with in-memory leases and incremental refresh (XW7) | `queue/test/fs-store.test.ts`, the bench above |
| Under load a partition leased one item twice (two deliveries, "could not record the attempt") | The watch event of a file this store had just renamed or created could run before the rename's own callback marked the name as its own, so a refresh replaced the entry; enqueue then put its entry over the one the refresh had already leased | Names are marked before the rename or unlink; enqueue keeps an entry a refresh put first | 4 parallel runs of `workers-linux.test.ts` (3 of 4 failed before, 0 after); a two-partition stress of 1000 items in the Linux container (1 in 4 runs lost a lease before, 0 in 6 after) |
| A worker that lost the bootstrap race answered "550 No such user" while the seed ran | It started serving at once | It waits for the seed's last principal (XW5) | `auth/test/service.test.ts` |
| `driver = memory` or `[processes] count = 0` with `nodes > 0` | Each worker would hold a private store | Refused at start (XW3) | `store-service.test.ts` |

The Linux container test (`node:24.22.1-bookworm-slim`, `--network none`, nodes=2, examples/suite services, store
processes count=2): SMTP mx/submission/submissions, LMTP, IMAP/IMAPS, POP3/POP3S, ManageSieve and HTTP (JMAP session,
autoconfig, admin livez, MCP metadata) answer real commands 6 rounds from both workers; every worker holds a listening
socket on every port (/proc); after SIGKILL of worker 1 the other serves every protocol, worker 1 is restarted and
binds every port again; 13 messages sent through mx are in one INBOX; IDLE sessions on both workers see a new message.
About 9 s.

Re-run: `node --test packages/kernel/haraka/test/workers-linux.test.ts` (`X_WORKERS_KEEP=1` prints the container log).

## Mailbox delivery with workers (p-perf item c, follow-up XW7)

`bench/mailbox/run.ts --nodes N` in a `node:24.22.1-bookworm-slim` container on this shared Mac (12 Docker CPUs, load
average 4–10 from other agents, so single runs vary up to 4×): 8 accounts, 50 connections, 4 KiB, 10 s, 2 store
processes, rounds interleaved. Medians (min–max):

| | nodes | delivered msg/s | SMTP msg/s | CPU ms/msg | drain after load |
| --- | --- | --- | --- | --- | --- |
| before XW7 (5 rounds) | 1 | 623 (118–763) | 1030 | 2.2 | 6.4 s |
| | 2 | 306 (213–591) | 780 | 7.0 | 7.2 s |
| | 4 | 498 (442–1073) | 677 | 7.6 | 0.8 s |
| after (4 rounds) | 1 | 639 (229–700) | 929 | 2.0 | 4.5 s |
| | 2 | 954 (684–1167) | 1201 | 2.3 | 2.5 s |
| | 4 | 826 (532–1058) | 834 | 3.4 | 0.2 s |
| after, `--queue-fsync false` (3 rounds, diagnostic) | 1 | 985 (909–989) | 2436 | 1.3 | 14.6 s |
| | 2 | 740 (659–1130) | 1807 | 1.7 | 14.2 s |
| | 4 | 1183 (1178–1370) | 1557 | 2.1 | 3.1 s |

- With 2 and 4 workers delivery keeps up with SMTP intake (drain 0.2–2.5 s); one worker builds a backlog (4.5 s, and
  15 s without fsync). nodes=4 is bound by the load generator, which shares the CPUs: in a profiled pair run
  nodes=4 delivered 1376 msg/s against 305 for nodes=1.
- CPU per message with 4 workers fell from 3.5× to 1.6× that of one worker. The profiles show no queue code in any
  worker's top entries now. What remains: the blob-pack catalog (`#tx`, `touch`: one SQLite file every worker writes),
  the directory reads per recipient, and per-process overhead; the store processes spend most of their time in
  `#commit` (fsync).
- Causes fixed on the way: every worker re-read the queue directory and walked every entry per watch batch, and raced
  the others for the same ready items (XW7); a worker that lost the directory bootstrap race served "550 No such
  user" until the seed finished, which made nodes=2 rows erratic (the loser now waits for the seed).

### After XW8 (p-perf's shared-mode changes on top of the partitions)

Same container bench, branch x-queue, 4 rounds fsync on and 3 rounds fsync off, load average 9–16 on the host. Medians
(min–max):

| | nodes | delivered msg/s | SMTP msg/s | CPU ms/msg | drain after load |
| --- | --- | --- | --- | --- | --- |
| fsync on | 1 | 376 (281–744) | 676 | 2.2 | 5.7 s |
| | 2 | 1091 (587–1226) | 1443 | 2.0 | 3.2 s |
| | 4 | 1081 (895–1176) | 1185 | 2.7 | 1.1 s |
| `--queue-fsync false` | 1 | 990 (863–1032) | 2326 | 1.3 | 13.5 s |
| | 2 | 545 (524–624) | 1182 | 1.9 | 17.6 s |
| | 4 | 1420 (1383–1448) | 1911 | 2.0 | 3.1 s |

nodes=4 delivers 1.4× (fsync off) to 2.9× (fsync on) what nodes=1 does, at 1.2–1.5× its CPU per message. nodes=2
without queue fsync stays below nodes=1 in every round (also before XW8); not investigated yet (suspect: the shared
blob-pack catalog, which two busy writers contend for most).

Re-run: `node bench/mailbox/run.ts --nodes 4 --accounts 8 --store-processes 2 --port <port>` (inside a Linux container
for SO_REUSEPORT).

## Gaps

- With `nodes > 0` each worker still runs its own FTS5 search process (`search = fts5`; indexing is compare-and-set
  across processes), KV, bans and metrics.
- macOS: node:cluster shares the listen sockets, so the EADDRINUSE class does not show there; the shared store and
  notifier run on macOS in `store-service.test.ts` and `cli.test.ts`.
- The webmail and admin UIs are not built in the read-only container mount; their mounts are not probed there.
