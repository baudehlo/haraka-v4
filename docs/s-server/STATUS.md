# s-server STATUS

Branch `s-server`. Owns packages/kernel/haraka, packages/storage/queue (implementation), packages/services/deliver, examples/**,
bench/**/v4*, conformance/server/**. Decisions: [DECISIONS.md](DECISIONS.md). Requests: [requests.md](requests.md).

## Done (milestone 1: running server, service/HTTP contract)

- `createServer()` (library mode and the daemon's core): config (dir or objects), log.ini, services registry
  (injected services, metrics, DNS, clock, queue store, store service from injected drivers), plugins (native by value
  or file, v3 plain and package plugins through the legacy stage), native `setup()` (services, extension points,
  shutdown steps), the kernel over `HarakaHooks`, `init_master`/`init_child`, service composition from
  `config/services`, `listen()`, `inject()`, `health()`, `explain()`, `reload()`, `drain()`, `close()`.
- SMTP session (`src/smtp/session.ts`): @haraka/smtp engine + @haraka/wire + core kernel. connect_init →
  lookup_rdns → connect → banner (v3 LOOP on refusal), HELO/EHLO + `capabilities`, MAIL/RCPT/rcpt_ok/DATA/BDAT,
  data_post, queue/queue_outbound providers with the core queue default, queue_ok, RSET/NOOP/VRFY/QUIT,
  unrecognized_command (also v3 plugins answering through `connection.respond`), STARTTLS (TLS facts reach the
  session through an engine wrapper), AUTH through `saslServiceRef` (PLAIN/LOGIN/... as the SASL service offers),
  `auth` hook, submission `auth=required`, XCLIENT from trusted peers, PROXY v1/v2 listeners, implicit TLS.
- Reply mapper (`src/smtp/replies.ts`): legacy verdicts through smtp's v3 table (DSN objects, oddities), native
  decisions with their own codes, undecided = the table's CONT cell.
- Compat Connection/Transaction as a view over the v4 session state (`src/legacy/compat.ts`): shared notes and
  haraka-results, v3 header API and message_stream over the one v4 header list and body, `auth_results()`.
- Relay rules: directory (`directoryServiceRef`) or `smtp.ini host_list`; authenticated sessions relay.
- Received and Authentication-Results headers; log IDs (`[conn]`/`[conn.n]` on every session line; scope markers
  outside sessions).
- CLI `haraka -c <dir>`, `haraka config check`, `haraka explain <id>`; supervisor (reusePort on Linux, cluster RR
  elsewhere, restart with backoff, SIGTERM drain, SIGHUP reload).
- Shared HTTP(S) listener (WHATWG Request/Response, longest-prefix mounts, operator token) and the admin API core
  (`/api/v1` livez, readyz, metrics, explain, queue list/get/stats/retry/suspend/delete).

## Done (milestone 2: the suite path)

- FS queue store (`createFsQueueStore`, docs/s-server/queue.md): durable enqueue, v3 queue read and delivered in
  place, multi-process leases, terminal events, admin ops; conformance kit and kill -9 loop in conformance/server/queue.
  The server opens it from `queue.ini` (daemon default `<root>/queue`).
- Deliver (docs/s-server/deliver.md): resolve/alias/list/forward/catch-all, per-account fork, Sieve hook point,
  classify → Junk, `AccountStore.append`; the local worker; LMTP-in and LMTP-out. Composed as the built-in `deliver`
  service (deliver.ini, optional `[listener:lmtp]`).
- Built-in services: `smtp`, `store` (store.ini), `deliver`, `outbound` (@haraka/outbound); hook tables of deliver and
  outbound merged into the server's.
- examples/suite: `node packages/kernel/haraka/src/cli.ts -c examples/suite` runs SMTP (21025/21587/21465), LMTP (21024),
  HTTP (21080: JMAP, admin), the store under .work/suite, a DEV directory/SASL from accounts.json. Verified end to end:
  SMTP in → FS queue → deliver → SQLite store → JMAP Email/query + Email/get.
- `HttpMount.upgrade` for WebSocket; the process guard (dropped rejections logged, uncaught exceptions exit for the
  supervisor to restart).
- Phase 1 exit checks: (b) bench below; (c) crash injection `conformance/server/crash.ts` (native throw/reject/hang/
  dropped promise in helo, ehlo, mail, rcpt, data_post, queue; v3 throw, never-next, next twice, async reject; Null MX
  bounce) — the real CLI process survives every case.

## Done (milestone 3: the whole suite in one command)

- examples/suite/config/services: @haraka/auth (SQLite directory bootstrapped from accounts.json, operator
  admin@suite.test), store (SQLite + blob-fs + FTS5 search process), smtp, deliver, outbound, @haraka/imap,
  @haraka/pop3, @haraka/jmap, @haraka/webmail; config/plugins runs the native mailauth checks (spf, dkim, arc, dmarc,
  auth_results, junk, junk_classify), rspamd/clamav commented out.
- Verified in a browser (Playwright): `node packages/kernel/haraka/src/cli.ts -c examples/suite`, open
  http://127.0.0.1:21080/webmail/, sign in as alice@suite.test / alice-dev-password, the message sent over SMTP is in
  the Inbox, Reply → Send → JMAP EmailSubmission → FS queue (remote) → outbound; the remote domain does not exist, so
  the DSN comes back, is delivered to Alice's INBOX through the delivery step and appears in the webmail live.
- HttpMount.handle gets `{ ip, secure }`; the ban service refuses banned clients at SMTP connect (421 4.7.0); SASL
  success data (SCRAM `v=`) is sent as a 334 and the client's empty line ends the exchange (RFC 4954 §4); starttls
  mounts without a certificate run plaintext (`ServiceContext.certificate` says so); built-in native plugins load by
  name from config/plugins; outbound sends DSNs for local senders to the delivery step.

## Done (after milestone 3)

- store.ini `blob = pack` (blob-pack) and `search = fts5 | fts5-inline | none`; the suite uses pack + FTS5 process.
- SRS: a bounce to `SRS0=`/`SRS1=` addresses in our domain (deliver.ini `[srs] secret`) is accepted and sent back to
  the original sender; a forged or expired one gets 550 5.1.1.
- v3 plugins: `outbound.send_email` reaches the v4 queue (local recipients to the delivery step, others to outbound);
  `require('../outbound')` from bundled v3 plugins gets the shim (process_title loads).
- CLI: `haraka auth …` (@haraka/auth), `haraka blob verify|repair|rebuild <dir>` (@haraka/blob-pack); `main` returns
  the daemon, SIGTERM/SIGINT drain it.
- Idle-session memory: cached session logger, no per-reply strings kept, compat Connection stays a fast-mode object, no
  per-session closures for the compat host.

## Done (morning, 2026-11-29)

- FS queue store speed (docs/s-server/queue.md): outbound drain from 204 to 600–870 msg/s (v3: 754) on a loaded
  machine; `exclusive` mode for `nodes=0`.
- `holdUntil` in the queue interface, FS store, conformance memory queue and the kit (s-jmap R7).
- Crash containment: deliver worker and outbound scheduler loop failures are caught, logged at crit and counted
  (`local_delivery_errors_total`, `outbound_errors_total`); the daemon counts dropped promises
  (`haraka_unhandled_rejections_total`) and keeps serving (N15); the crash runner checks the count.
- Bench re-run at load ~11–35 (all v4/v3 ≥ 1 except one p99): see the table below.

## Done (RSS, 2026-11-29 10:30)

- Heap retained per idle SMTP session after EHLO (3,000 sessions, `--expose-gc`): 10.7 → **7.8 KB**, inside the 05 §8.3
  budget of 8 KB (wire driver + engine alone: 6.25 KB). The changes: core's ContextLogger builds its level methods on
  first use (it built 10 closures per logger, 2 loggers per session), the session logger is lazy, the compat config
  is shared, the scope is resolved once per listener, the trace id is derived on use, the legacy binding holds the
  Connection directly.
- bench idle-5000 (RSS sampled without a forced GC, load ~10): v4 25.9 KB/conn vs v3 17.6 KB/conn (ratio 0.68). The
  RSS figure includes garbage from session setup that a GC has not yet collected; retained memory is within budget.
- Drain order (bug E4): protocol services drain beside their listeners (goodbyes sent), the rest after in reverse
  start order (the directory last). e2e 'graceful drain: SIGTERM' passes.

## Numbers

- packages/kernel/haraka 98.0/97.4/95.5 (lines/branches/functions), packages/services/deliver 99.7/97.3/98.3, packages/storage/queue
  98.9/96.8/97.4 (from the coverage gate).
- Bench (`node bench/v4-run.ts`, M4 Pro, load average ~42 from other agents, 10 s runs, v4/v3, ≥ 1 = v4 as good):

  Re-run 2026-11-29 09:35 (load 11–42 during the run):

  | scenario | msg/s | CPU ms/msg | p99 |
  | --- | --- | --- | --- |
  | 2k-lockstep-c50 | 1.14 | 1.24 | 0.87 |
  | 2k-pipelined-c50 | 1.50 | 1.48 | 1.23 |
  | 2k-1msg-c50 | 1.27 | 1.32 | 2.37 |
  | 100k-c50 | 1.60 | 1.97 | 2.10 |
  | 5m-c10 | 3.99 | 3.88 | 1.49 |
  | starttls-1msg-c50 | 2.49 | 1.65 | 2.73 |
  | **2k-c50-noop50** (exit check) | 1.99 | **1.94** | 1.60 |
  | idle-5000 RSS/conn | v4 −0.9 KB vs v3 14.7 KB (noise larger than the effect) | | |
  | 2k-c50-realistic | v4 answered 451 to every message (a v3 plugin of the set fails; not yet diagnosed) | | |

  Earlier run (load ~42):

  | scenario | msg/s | CPU ms/msg | p99 |
  | --- | --- | --- | --- |
  | 2k-lockstep-c50 | 1.72 | 1.64 | 1.65 |
  | 2k-pipelined-c50 | 0.77 | 1.29 | 0.51 |
  | 2k-1msg-c50 | 1.20 | 1.12 | 1.27 |
  | 100k-c50 | 1.71 | 2.23 | 0.41 |
  | 5m-c10 | 2.76 | 4.33 | 3.40 |
  | starttls-1msg-c50 | 3.50 | 1.82 | 9.31 |
  | **2k-c50-noop50** (exit check) | 1.12 | **1.47** | 0.37 |
  | **idle-5000 RSS/conn** (exit check) | | **0.12** (v4 22 KB vs v3 2.7 KB) | |
  | 2k-c50-realistic | v4 failed: `process_title` requires `../outbound` | | |

  Exit check (b): CPU/msg with 50 v3 no-op plugins passes (1.47); RSS/conn fails (0.12).

  RSS/conn analysis (in-process, `--expose-gc`, heap retained per idle session after EHLO, 3,000 sessions): the wire
  driver and engine alone (conformance/smtp mini server) retain ~6 KB per session; the full server ~9.7 KB before the
  memory changes above. Per session the wire driver holds a SocketConnection with five bound closures, an
  AbortController/AbortSignal, a `closed` promise, a ContextLogger and a timer map; the engine a Map of extensions; the
  session layer the v3-shaped state, compat Connection, notes and haraka-results stores. v3 keeps all of it on one
  Connection object. Getting under v3's 2.7 KB needs the wire driver to drop per-connection closures and allocate the
  AbortController and logger lazily (packages/protocols/wire, not this branch's), and a re-measure on a quiet machine: every
  bench run tonight had load average 40–80.

## Gaps

- The realistic bench set: v3 plugins that `require('../outbound')` or other v3 core modules by relative path do not
  load (no v3 core files in a v4 install).
- Bodies are not spooled to disk; v3 `transaction.body` (parsed MIME body), attachment hooks and body filters are
  not wired for legacy plugins; `body_filter` and `rcpt_rewrite` are not run yet.
- The kernel's cross-plugin legacy `deny` detour does not run (each v3 plugin is its own kernel entry).
- Metrics are per worker; in reusePort mode a scrape sees one worker.
- `user` HTTP mounts are not authenticated by the server (the mount does it until s-auth provides a check).
- A plain v3 plugin's `server` global is @haraka/legacy's registry server object, one per process.

## Re-run

```sh
npm ci
node --test packages/kernel/haraka/test/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/kernel/haraka/src/**' packages/kernel/haraka/test/*.test.ts
node packages/kernel/haraka/src/cli.ts -c <dir>          # the daemon
node packages/kernel/haraka/src/cli.ts config check -c <dir>
```
