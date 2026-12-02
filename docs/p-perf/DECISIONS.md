# p-perf decisions

Each entry: decision, why, the main alternative, how to change it.

## P1. One suite command, repetitions outermost, v3/v4 order alternating

`node bench/suite.ts` runs every area once per repetition (5 by default); inside a repetition each SMTP scenario runs
v3 then v4, the next repetition v4 then v3. Reported: median and min–max per metric. Why: the Mac is shared (other
agents, Docker, Matt's test instance), and load drifts over minutes; spreading each target's runs over the whole suite
and swapping who goes first keeps drift from favouring one side. Alternative: all repetitions of one scenario back to
back (faster to read, more exposed to drift). Change: `runSuite` and `order` in bench/suite.ts.

## P2. Bench ports 40500–40999

v4 instances 40500–40503, v3 40525–40528, mailbox bench 40700, IMAP perf 40600; everything else port 0. Why: the
task's range; v3 needs a fixed `listen=` in its config, and the instances are written once by `bench:setup`.
Change: `instances` in bench/lib/v3.ts, `v4Port` in bench/lib/v4.ts.

## P3. Bench v4 instances lift the per-listener connection caps

`max_connections=0`, `max_connections_per_ip=0` in the v4 bench `smtp.ini`. Why: since sec-input (2026-12-01) a v4
listener allows 100 connections per address by default; every bench connection comes from 127.0.0.1, so idle-5000
hung (sessions 101+ got 421 and the idle holder waited for ever) and the throughput scenarios would measure the cap.
v3 has no such cap. The idle holder now also resolves on close. Alternative: run the generator from many source
addresses (needs loopback aliases, root). Change: `writeV4Instance` in bench/lib/v4.ts.

## P4. The load generator ends each session with an RST

After the 221 to QUIT, smtpgen calls `resetAndDestroy()`. Why: on macOS (16,384 ephemeral ports, MSL 15 s, so
TIME_WAIT lasts 30 s) a one-message-per-session run at > 550 sessions/s exhausts the ports; whichever target ran
second then measured SYN retries (v4 2k-1msg 108 msg/s with a 2 s p99, STARTTLS 2.6 msg/s with a 6 s p99, in the
first baseline attempt). With the RST neither side keeps TIME_WAIT; v3 2k-1msg went from 786 to 3,497 msg/s (05's
v3 baseline: 3,500). Alternative: wait 30 s between scenarios (still saturates within one 12 s run at > 1,300/s).
Change: the `quit` case in bench/smtpgen/session.ts.

## P5. Mailbox bench: the real server, counted in the store

`bench/mailbox/run.ts` starts `haraka -c` with `@haraka/auth`, `store` (sqlite + blob-pack, 2 store processes),
`smtp` and `deliver`, accounts user0…user7@example.com, then loads SMTP with recipients cycling over the accounts.
Delivered messages are counted by reading each account database read-only; CPU is summed over the server and its
store processes (`ps`). Why: the path a real install runs (queue fsync, deliver worker, store processes), so the
number answers "how fast does mail reach a mailbox". Alternative: s-packperf's store-level `pack-bench.ts` (kept; it
isolates the store). Change: bench/mailbox/run.ts.

## P6. On macOS, Node's fsync is F_FULLFSYNC

Measured: `fs.fsyncSync` and `fs.fdatasyncSync` take 3.7–3.8 ms on this Mac, the same as `fcntl(F_FULLFSYNC)`
(4.3 ms, ~290/s for the whole device whatever the parallelism), against 0.1 ms for plain `fsync(2)`. libuv issues
F_FULLFSYNC on Apple platforms. docs/s-server/queue.md decision 4 says the opposite; it is wrong. Consequence: every
v4 path that fsyncs per message (FS queue enqueue, complete) is bound by device flushes on this Mac, near 300/s for
the queue and shared with every process on the machine. v3 never fsyncs its queue. These numbers are therefore
reported with the fsync cost named, and the Linux runs (bench/ec2) are the fair comparison. Alternative: none in
Node short of a native addon. Change: n/a.

## P7. Deliver concurrency default 32

`deliver.ini [main] concurrency` 4 → 32 (and `startLocalDelivery`'s default). Why: each local delivery waits on
device flushes (blob segment, store commit, queue completion); with 4 in flight the group commits stay small and
delivery ran at ~100 msg/s while SMTP accepted ~330. 32 gave 233–253 msg/s (fsync on, device-bound here), 64 a little
more (274–300). Memory: a delivery holds its whole message, so in-flight bytes are up to 32 × the message size (the
SMTP side caps in-memory bodies at 512 MB). Alternative: a byte budget per worker (the queue item has `size`), more
code for a case the default handles. Change: `deliver.ini`, or `deliverSchema` in packages/kernel/haraka/src/deliver-service.ts.

## P8. FS queue: a lease index per destination; the deliver worker refills from destinations it knows are due

`lease()` takes the first `limit` items from two heaps per destination (ready items by priority, age, id; not-yet-due
items by time), with stale slots dropped as they come out and a rebuild when they pile up. `ready()` stays an exact
walk, but the deliver worker calls it only when the destinations it last found due give nothing. Why: both walked
the whole backlog for every attempt, so a backlog cost O(n) per message (25–34% of the server's CPU with 3,000–20,000
queued). Alternative: exact per-destination counters kept on every state change (more places to get wrong; `ready()`
counts are part of the queue contract tests). Change: `#index`/`lease` in packages/storage/queue/src/fs-store.ts, `refill`
in packages/services/deliver/src/worker.ts.

## P9. Legacy config reads come from memory while the file's presence is unchanged

haraka-config caches files it found, but for a missing file it re-arms its watcher (`statSync`) on every `get()`.
`rcpt_to.host_list_base` calls `get('host_list_regex')` per MAIL and haraka-results reads `results.ini` per
transaction: 30–38% of v4's CPU per message in the SMTP bench. `memoizeConfigReads` (packages/kernel/legacy) patches the
`Config` prototype of the haraka-config copies v4 uses: a result is served from memory while `existsSync` of its
file(s) gives the same answer as when it was read, and until haraka-config's reload callback fires. A file created
after a lookup is read at once, as in v3 (the parity test checks this). Alternative: fix it upstream in haraka-config
(cache the missing state, the watcher already sees a file appear); recommended, and then this patch can go. Change:
packages/kernel/legacy/src/config-memo.ts.

## P10. MailView methods on a shared prototype

`mailView()` returned an object of ~45 closures; every IMAP/POP3/JMAP session holds one. The methods now live once on
a prototype and the per-view state is one object under a symbol. Idle authenticated IMAP session heap 25.5 → 22.5 KB
(11-28: 19.1 KB). The rest of the growth since 11-28 (SessionAccounts, listeners, the per-session watch) is not
addressed. Alternative: one AccountStore and view per account and actor shared by its sessions (bigger change:
per-view caches would need to be safe to share). Change: packages/storage/store/src/sharing/mail-view.ts.

## P11. Wire: the end-of-session destroy timer is cleared at close

`#end()` arms a `writeStallMs` (30 s) timer that destroys a socket whose peer never finishes the close; it was never
cleared, so every closed connection (socket, engine, session, ~10.6 KB) stayed reachable for 30 s. Now it is cleared
in `#onClose`, and the refusal path clears its own timer on the socket's close. Test: a closed connection is
collectable (WeakRef + forced GC). Alternative: `timer.unref()` alone (it was already unref'd: unref keeps the process
from waiting, not the closure from being retained). Change: packages/protocols/wire/src/socket-driver.ts.

## P12. The DATA scanner searches a one-byte string copy of each chunk

`#scan` keeps its per-line rules (dot-stuffing, bare CR/LF, line length) but looks for LF and CR with
`String#indexOf` on `chunk.toString('latin1')`, not `Buffer#indexOf`. Why: `Buffer#indexOf` crosses into C++ on every
call and a 5 MB base64 body has ~70,000 lines; String#indexOf is a V8 builtin (microbench: 1.0 vs 2.3 ms per 5 MB). The
copy costs one memcpy per chunk. Alternative: a byte loop in JS (slower, 3–4 ms per 5 MB), or a native scanner (an
addon, not wanted). Change: `#scan` in packages/protocols/smtp/src/server-engine.ts.

## P13. Store RPC codec: tags applied by a JS walk, not a JSON replacer/reviver

`encode` walks the value and builds a tagged copy, then calls `JSON.stringify` without a replacer; `decode` calls
`JSON.parse` without a reviver and replaces tagged objects in place (`Object.defineProperty`, so a `__proto__` key
stays an own property). Output is byte-identical (checked on 7,496 captured RPC lines). Why: the replacer and reviver
call back into JS for every key; decode was 4× slower. Alternative: a binary codec (v8.serialize) — faster still, but
changes the wire format and its debuggability. Change: packages/storage/store-sqlite/src/codec.ts.

## P14. IMAP sessions watch grants lazily

`SessionAccounts` registered `sharing.watchAccess` in its constructor; it now registers on the first `others()` (the
account list it invalidates) or when `onAccess` is set (NOTIFY). A session that only uses its own account holds no
listener. Idle authenticated session heap 22.5 → 21.0 KB. Alternative: one watcher per actor per process, shared by its
sessions. Change: packages/protocols/imap/src/session/accounts.ts.

## P15. FS queue shared mode: lost claims and watch batches refresh what changed

With `nodes > 0` every worker indexes every queue file and races for every new item. A lost claim (rename ENOENT)
requested a full directory scan followed by a walk of every entry; with a backlog that walk was 82 % of a worker's
CPU. Now, with a live watch, a lost claim re-reads only its old name (the watch reports the new one); without a watch
it still scans. A watch batch wakes only the entries it refreshed (`#wakeFor`); it rescans only when the batch is more
than a quarter of the queue (and over 64 names); `#suspendedUntil` returns at once when nothing is suspended. The
30 s rescan still heals missed events. Alternative: lease affinity (each worker leases what it enqueued first), which
avoids the race itself; a bigger change to the queue contract's multi-process cases. Change:
packages/storage/queue/src/fs-store.ts.

## P16. EC2 mailbox and IMAP rows run the daemon with workers and the product defaults

The v4 mailbox rows run `smtp.ini nodes` workers (EC2: `cpus`, 8 and 4 measured) sharing `STORE_PROCESSES` store
processes, with the product default `search = fts5`; the IMAP row runs the `haraka` daemon (`@haraka/auth`, `store`,
`@haraka/imap`, `nodes=cpus`) with the accounts bootstrapped from `accounts.json`, so their passwords carry v4's
default scrypt hash (`auth.ini scrypt_cost` 15) and every LOGIN verifies it. Why: Stalwart and Dovecot use every core,
index full text and hash passwords at LOGIN; one v4 process, `search = none` and the fixture SASL of
conformance/imap/server.ts each favoured or disfavoured v4. `compare.sh` `LABEL` and one compare run per line of
`BENCH_COMPARE_ENV` let one EC2 run measure several settings; the published row is the best median, the others are in
RESULTS.md. Alternative: keep `conformance/imap/server.ts` (no directory, no workers). Change: `bench/ec2/haraka-v4/run.sh`
(`HARAKA_NODES`, `STORE_PROCESSES`, `SEARCH`).

## P17. Workers get `--max-semi-space-size=8`

The supervisor adds `--max-semi-space-size=8` to each worker's Node flags unless the operator set one (flags or
`NODE_OPTIONS`). Why: V8 sizes the young generation for a process alone on the machine; under SMTP relay load each
worker held ~100 MB of it. In a Linux container (4 workers, 50 sessions of 100 × 2 KB messages, 2 rounds) the peak per
worker fell from 190–260 MB to 110–135 MB and idle from ~110 to ~90 MB, with CPU per message 3.1 → 2.9 ms and the same
rate; 4 MiB measured the same, 2 MiB promoted more to the old space (higher peaks). A single process (`nodes=0`) keeps
V8's default. Alternative: leave it to `NODE_OPTIONS` (every operator of a multi-worker install would have to know).
Change: `WORKER_SEMI_SPACE_MB` in packages/kernel/haraka/src/supervisor.ts.

## P18. An outbound attempt's deadline is a cleared timer

`#attempt` aborts after 0.9 × lease through its own `setTimeout`, cleared when the attempt ends, instead of
`AbortSignal.timeout()`. Why: that timer and its signals lived for 9 minutes (default lease 10 min) after every attempt:
6,300 live timers per worker 10 s into a relay load, growing with the delivery rate. Alternative: a shorter lease.
Change: `#attempt` in packages/services/outbound/src/runner.ts.

## P19. `@haraka/mailauth` loads only for the plugins that use it

`builtinPlugins(configDir, names)` imports `@haraka/mailauth` (spf, dkim, arc, dmarc, auth_results, junk,
junk_classify) only when config/plugins names one of them. Why: it adds ~25 MB of anonymous memory to every process
that imports it, and an install without those plugins (the relay bench, a submission-only relay) never runs it. The
other built-ins stay static: rspamd, clamav and external add under 2 MB, and @haraka/dav is imported by the store
service anyway. Alternative: lazy imports for every service package (a larger change to service composition).
Change: `mailauthPlugins` in packages/kernel/haraka/src/create-server.ts.

## P20. The store owns IMAP's `\Recent` mark

`AccountDriver.claimRecent(mailbox, through)` (driver contract 11) raises a mailbox's mark and returns the one before;
IMAP SELECT, new-message announcements and STATUS RECENT use it instead of a map in each IMAP process. The memory and
SQLite drivers keep the mark in the account's engine, in the one process that owns the account (the store process
with `[processes] count > 0`), in memory, as a call like any read in the account's group commit; Postgres keeps it in `mailboxes.recent_uid` (schema
v4) and updates it in one statement under the row lock. Why: with `smtp.ini nodes > 0` each worker had its own map and
a new message was `\Recent` in one session per worker (imaptest: "\Recent flag in multiple sessions"); the store is
already the one owner of each account for every worker and cluster node. Not durable on SQLite: after a restart
messages can be `\Recent` again, as before. Alternative: the notifier hub in the supervisor (no contract change, but
no answer for cluster nodes on Postgres). Change: `claimRecent` in packages/storage/store/src/core/engine.ts and
packages/storage/store-postgres/src/driver.ts.

## P21. Socket paths over the OS limit fail at start, naming the path

The store service checks each store-process and notifier-hub socket path against `sockaddr_un.sun_path` (108 bytes on
Linux, 104 on macOS and the BSDs, measured with `net.listen`) and refuses a longer one with `CONFIG_INVALID`: "[processes]
socket_dir: socket path … is N bytes, over this system's limit of M; set a shorter socket_dir". Why: a deep data
directory made `listen` fail with a bare EINVAL naming only the path. Alternative: derive a short path (a hash under
the temp directory) when the configured one is too long; that moves the sockets out of the install's directory (other
permissions, cleanup, two installs to tell apart), and `socket_dir` already lets the operator choose. Change:
`unixSocket` in packages/kernel/haraka/src/store-service.ts.

## P22. Store drivers and `@haraka/dav` load only when configured

The store service imports `@haraka/blob-s3`, `@haraka/store-postgres` and `@haraka/search-postgres` when store.ini
selects them, and reads `dav.ini`'s shape from `@haraka/dav/config` (a new subpath export with no runtime imports);
the server builds the `@haraka/dav` service and the `imip` plugin from dynamic imports, when `config/services` or
`config/plugins` names them. Measured idle in a Linux container (one process, 4 starts each, median anonymous
memory): relay instance 92 → 88.5 MB, mailbox instance (SQLite, FTS5) 91 → 84.5 MB. Smaller than hoped: the
third-party libraries are 4–5 MB each (pg, ldapts and jose are still loaded by `@haraka/auth`'s index, which every
process imports), and most of a worker is the code of the packages it uses. Alternative: one lazy entry per service
package in the composition (each service already loads through `config/services`; the cost is the shared packages
they import). Change: `store-service.ts` and `create-server.ts` (`lazyPlugins`, the `@haraka/dav` builtin).

## P23. With workers, the supervisor indexes FTS5 for all of them

With `smtp.ini nodes > 0`, store-sqlite, `search = fts5` and the `in-process` notifier (the defaults), the supervisor
runs one `SearchIndexer` over a store-process client and one FTS5 process; the notifier hub passes it every beacon a
worker publishes (`onPublish`), and the workers' store services do not index (`indexInBackground: false`). A worker
still forks its own FTS5 process on its first search, to read candidates. Why: each worker indexed what it committed
in its own FTS5 process: every worker read the same change log and message text and raced the others to apply it
(compare-and-set on the watermark), and at 16 workers on EC2 that was 4.4 of 9.8 ms CPU per delivered message.
Alternative: index in the store processes, next to the account files (one owner per account, but tokenising would run
on the loop that commits mail). Other drivers, notifiers and indexes keep indexing in each worker. Change:
`supervisorIndexes` and `sharedIndexer` in packages/kernel/haraka/src/store-service.ts.

## P24. blob-pack checks a blob before refreshing it

`Catalog.touch` looks the id up first and runs its UPDATE only for a stored blob. Why: every new blob ran
`UPDATE blobs SET touched … WHERE id = ?` (deduplication), and an UPDATE takes SQLite's write lock even when no row
matches; with workers, each new message waited for the other processes' catalog writes (profile: 5 → 176 µs per
message in `touch` from 1 to 4 workers). Alternative: one catalog writer for all processes. Change: `touch` in
packages/storage/blob-pack/src/catalog.ts.

## P25. Store RPC lines are written once per loop turn

`lineWriter` in packages/storage/store-sqlite/src/rpc.ts queues the request lines (worker side) and reply lines (store-process
side) of one loop turn and writes them with one `socket.write` at `setImmediate`. Why: one write per call was a
syscall per call; a store process answering many workers spent 44 µs per delivered message in socket writes.
Measured (Linux container, `nodes=4`, 8 accounts, `search = none`, `--cpu-prof`): store-process main-thread time per
delivered message 1.21 → 0.85 ms, its socket-write time 44 → 23 µs; total CPU per message within this machine's noise
(nodes=4: 3.74 → 3.39 ms, nodes=16: 6.6 → 6.8 ms, 4 rounds each). Worker-side writes are mostly SMTP replies, which
the wire driver already corks per turn. Alternative: `socket.cork()` per turn (the same, but a destroyed socket and
the reconnect path need more care). Change: `lineWriter`.

## P26. `@haraka/auth` loads pg, ldapts and jose only for their backends

The Postgres directory imports `pg` when it opens, the OIDC verifier imports `jose` when it first fetches keys or
verifies a token, and the LDAP directory loads `ldapts` (synchronously, with `createRequire`: the constructor checks
the filters) on first use. The index still exports every backend. Why: every process imports `@haraka/auth` (the CLI,
the directory, SASL), and the three libraries loaded in every worker, store process user or not. Measured idle in a
Linux container (one process, 4 starts, median anonymous memory): relay instance 83.5 → 80 MB, mailbox instance
87 → 81 MB. Alternative: subpath exports per backend (`@haraka/auth/ldap`), which changes the public API. Change:
packages/services/auth/src/directory/postgres.ts, ldap.ts, oidc.ts.

## P27. The SQLite directory answers repeated reads from memory until the file changes

`openSqliteDb` keeps the rows of each SELECT (by statement and parameters, up to 2,000) and drops them all when
`PRAGMA data_version` moves (another connection, i.e. another worker or the CLI, committed) or when this connection
runs any other statement (its own writes, `INSERT … RETURNING`, transactions). The version is read once per loop turn,
so another process's commit is seen from the next turn. Why: a delivered message read the same domain, principal,
emails and memberships rows ~30 times. Measured (Linux container, 8 accounts, `search = none`): SQLite directory
statements per delivered message 29.1 → 0.01, plus 0.7 `data_version` checks (one process, statements counted by
`StatementSync` in the process); directory time per
delivered message in the workers 218 → 49 µs (`--cpu-prof`, `nodes=4`); CPU per message `nodes=1` 2.21 → 1.67 ms,
`nodes=4` 3.20 → 2.53 ms (3 rounds, median). Postgres and LDAP directories are unchanged (LDAP has its own TTL
cache). Alternative: a cache with a TTL, or per transaction (stale for the TTL; or only within one message). Change:
`cachedAll` in packages/services/auth/src/directory/sqlite.ts.

## P28. blob-pack: catalog checkpoints in a store process, lock waits off the loop

With store processes (`[processes] count > 0`), a worker's blob-pack catalog turns SQLite's automatic WAL checkpoint
off and asks a store process to checkpoint it every 256 commits (`checkpoint` seam, store-sqlite
`checkpointFile`: a PASSIVE checkpoint there). A batch's catalog commit no longer waits for another process's write
lock in SQLite's busy handler, which sleeps on the event loop: `commitBatchUnblocked` begins with `busy_timeout = 0`
and retries on timers (1–16 ms). Why: the automatic checkpoint ran inside a worker's COMMIT, copying pages and syncing
on the loop that serves SMTP (RESULTS Findings 4: 10–50 ms on macOS). Measured (Linux container, `nodes=4`, 8
accounts, `--cpu-prof`): catalog blocks over 5 ms in the workers 44 → 13 per run, catalog time per message 227 → 193
µs, store-process time per message 1,202 → 787 µs (it also has the P25 writes); CPU per message `nodes=4` 3.13 → 2.54
ms, `nodes=16` 5.5 → 6.0 ms (noise on this machine). Without store processes the catalog checkpoints itself, as
before. Not done: one catalog writer for all processes (the commits per worker stay; each costs ~35 µs alone, more
when another process's commit invalidated its page cache). Alternative: checkpoint from a timer in the worker (still
on its loop). Change: `checkpoint` in packages/storage/blob-pack/src/store.ts, `commitBatchUnblocked` in catalog.ts,
`checkpointFile` in store-sqlite.

## P29. fsync off is a product setting, one per layer

`queue.ini [main] fsync` (it existed; now documented and warned about) and a new `store.ini [main] fsync`, both
default `true`. `store.ini fsync = false` sets store-sqlite account files to `synchronous = OFF` (and ignores
`[sqlite] fullfsync`; store processes get `--no-fsync`), skips blob-fs's blob and directory fsyncs, and skips
blob-pack's segment sync, its new-segment directory sync and sets its catalog to `synchronous = OFF`. Not changed:
the directory (`auth.ini`; admin writes, not on the mail path), the FTS5 index (rebuilt from the store), recovery and
compaction, Postgres and S3 (their durability is the server's). Worker 1 (or the single process) logs one warning at
start per setting. Why: Matt S. asked for it (decision N18). Alternative: one global switch in `smtp.ini` (one place,
but the queue and the store are separate files an operator already tunes). Change: `fsync` options in
packages/storage/store-sqlite, blob-fs, blob-pack; `storeConfigShape`; the warnings in packages/kernel/haraka.
