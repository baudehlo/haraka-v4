# p-perf results

Haraka v4 against Haraka v3.4.2 and against the v4 budgets (research 05 §8.3, 08 §10 M4, s-packperf). Machine: Apple
M4 Pro, 12 cores, 24 GiB, macOS 27.2, Node 24.22.1, shared with Matt's test instance, other agents and Docker (load
average 3–20; `machine.json` in each results directory lists the busiest processes and containers at start and end).

Method: `node bench/suite.ts --reps 5` (bench/README.md). Median of 5 runs, (min–max). v3 and v4 alternate which runs
first. Ratios are oriented so that ≥ 1.0 means v4 is at least as good. "Before" is `main` at 48cb6a2 (2026-12-01
17:11 EST, [results/baseline/](results/baseline/)); "after" is p-perf with the fixes below (2026-12-01 18:46 EST,
[results/after1/](results/after1/)). Linux: the section below and [COMPARISON.md](COMPARISON.md) (EC2, against
Postfix, KumoMTA, Stalwart and Dovecot).

## Summary

| area | scenario | v3 | v4 before | v4 after | budget |
| --- | --- | --- | --- | --- | --- |
| SMTP inbound | 2 KB lockstep, CPU ms/msg | 0.177 | 0.119 | **0.088** | ≤ 0.10 (met) |
| SMTP inbound | 2 KB pipelined, CPU ms/msg | 0.167 | 0.098 | **0.071** | ≤ 0.10 (met) |
| SMTP inbound | 2 KB one message per session, CPU ms/msg | 0.293 | 0.242 | **0.172** | – |
| SMTP inbound | 5 MB, CPU ms per MB | 5.2 | 1.29 | **0.84** (batch 2) | ≤ 1 (met) |
| SMTP inbound | STARTTLS added CPU (TLS 1msg − plain 1msg) | 0.38 ms | 0.39 ms | **0.27 ms** | ≤ 0.3 ms (met) |
| SMTP inbound | ELD p99, 10 × 5 MB senders | 54 ms | – | 8.1 ms | ≤ 50 ms (met; 05 asks 50 senders) |
| SMTP inbound | idle-5000 RSS KB/conn (no forced GC) | 18.1 | 22.9 | 21.8 | ≤ 8 (missed; s-server: 7.8 KB heap retained) |
| SMTP inbound | peak RSS, 2 KB one message per session | 298 MB | 1,385 MB | **481 MB** (batch 2) | – (Findings 6) |
| Outbound | FS queue, fsync on, msg/s | 3,264 (disk, no fsync) | 862 | 808 | ≥ v3 (device-bound here) |
| Outbound | FS queue, fsync off (like for like with v3), msg/s | 3,264 | – | **7,134** | ≥ v3 (met) |
| Outbound | memory queue, msg/s | – | 5,830 | 5,853 | – |
| Mailbox | SMTP → deliver → store, 1 / 8 accounts, delivered msg/s, fsync on | – | 99 / 97 | **246 / 226** | device-bound here (Findings 3) |
| Mailbox | same, queue fsync off (diagnostic), delivered msg/s | – | – | **1,116 / 1,091** | ≥ 1,000 per store process (met) |
| Mailbox | CPU per delivered message, 1 / 8 accounts, fsync on | – | 5.16 / 5.92 ms | **2.66 / 3.33 ms** | – |
| IMAP 100k | SELECT | – | 12.4 ms | 11.9 ms | ≤ 50 ms (met) |
| IMAP 100k | idle authenticated session | – | 10.3 KB RSS, 24.8 KB heap | 8.8 KB RSS, 21.9 KB heap; **20.5 KB heap** with P14 | ≤ 20 KB RSS (met) |
| imaptest | stress, 10 clients, 300 s, sqlite + FTS5 | – | 4,253 cmd/s, 0 errors | 4,873 cmd/s, 0 errors | 0 errors (met) |

## Fixes (one commit each, on branch p-perf)

| area | cause (found with `--cpu-prof` / heap snapshots) | fix | package | before → after |
| --- | --- | --- | --- | --- |
| Relay, mailbox with `nodes > 0` | workers sharing the queue directory race for every new item; each lost claim ran a full directory scan plus a walk of every entry (`#wake`: 82 % of a worker's CPU) | refresh the lost name only (the watch brings the new one), wake only refreshed entries, rescan only for big batches (P15) | queue | nodes=2 mailbox (Mac): 2.74–3.04 → 2.13–2.15 ms CPU/msg |
| Mailbox, IMAP | the store RPC codec used a JSON replacer and reviver (a JS callback per key) | tag/untag in a JS walk (P13) | store-sqlite | decode 4×, encode 1.4× faster; mailbox CPU/msg −5 to −7 % |
| Mailbox | 4 local deliveries in flight; each waits on device flushes | default 32 (DECISIONS P7) | deliver, haraka | delivered 99 → 246 msg/s (1 account) |
| Mailbox, outbound | FS queue `lease()` sorted the whole backlog, `ready()` built 2 key strings per item; both per attempt | per-destination lease index (heaps); `ready()` per destination (P8) | queue | fs-store 2.8 s → 0.4 s CPU of 11 s; with queue fsync off 849 → 1,017 msg/s |
| Mailbox | the deliver worker called `ready()` (a full walk) after every attempt; a kick during the pump's tail was lost | refill from known due destinations; re-kick after the pump (P8) | deliver | queue fsync off: 1,017 → 1,123 msg/s, 1.38 → 1.25 ms CPU/msg |
| SMTP | haraka-config re-arms its watcher (`statSync`) on every `get()` of a missing file; v3 plugins (per MAIL) and haraka-results (per transaction) call it | config reads from memory while the file's presence is unchanged (P9) | legacy | CPU/msg −21 to −25 % in every 2 KB scenario |
| IMAP | `mailView()` built ~45 closures per session | methods on a shared prototype (P10) | store | idle session heap 25.5 → 22.5 KB (memory store) |
| IMAP | every session registered a grant watcher at login | watch from the first account list or NOTIFY on (P14) | imap | idle session heap 22.5 → 21.0 KB (11-28: 19.1) |
| SMTP | every closed connection stayed reachable for 30 s: wire's end-of-session `destroy` timer was never cleared (heap snapshot: Timeout → closure → SocketConnection, 10.6 KB per session) | clear it at close; also on the refusal path | wire | 2k-1msg peak RSS 1,385 → 481 MB, heap a 90–205 MB sawtooth (was a climb to 1.1 GB) |
| SMTP | the DATA scanner called `Buffer#indexOf` twice per line (a C++ call each; 70,000 lines per 5 MB) | search a one-byte string copy of the chunk (`String#indexOf`) | smtp | 5m-c10 6.16 → 4.19 ms CPU/msg (0.84 ms/MB), 281 → 469 msg/s; 100k 0.201 → 0.175 |
| Harness | v4's per-address connection cap (sec-input) hung idle-5000; macOS ephemeral-port exhaustion in one-message runs | caps lifted in bench instances, RST at session end (P3, P4) | bench | v3 2k-1msg 786 → 3,605 msg/s (05: 3,500) |

## After the fixes (bench/results/2026-12-01T23-46-23-838Z)

### SMTP inbound (every scenarios.json scenario; ratio = after/v3)

| scenario | metric | v3 | v4 before | v4 after | v4/v3 |
| --- | --- | --- | --- | --- | --- |
| 2k-lockstep-c50 | msg/s | 6,094 (5,871–6,144) | 9,264 (8,791–9,428) | 13,070 (12,717–13,347) | 2.14 |
| 2k-lockstep-c50 | CPU ms/msg | 0.177 (0.175–0.184) | 0.119 (0.118–0.127) | 0.088 (0.086–0.090) | 2.01 |
| 2k-lockstep-c50 | p99 ms | 14.98 (14.55–15.36) | 10.20 (10.11–12.01) | 7.35 (7.22–7.49) | 2.04 |
| 2k-pipelined-c50 | msg/s | 6,549 (6,322–6,610) | 11,655 (11,510–11,803) | 16,588 (15,871–16,883) | 2.53 |
| 2k-pipelined-c50 | CPU ms/msg | 0.167 (0.163–0.173) | 0.098 (0.097–0.098) | 0.071 (0.070–0.074) | 2.35 |
| 2k-pipelined-c50 | p99 ms | 10.90 (10.74–11.31) | 8.20 (7.95–8.27) | 5.73 (5.62–6.05) | 1.90 |
| 2k-1msg-c50 | msg/s | 3,680 (3,672–3,747) | 4,844 (4,574–4,967) | 6,829 (6,747–6,970) | 1.86 |
| 2k-1msg-c50 | CPU ms/msg | 0.293 (0.288–0.294) | 0.242 (0.236–0.246) | 0.172 (0.170–0.179) | 1.70 |
| 2k-1msg-c50 | p99 ms | 6.27 (6.01–6.42) | 4.00 (3.82–6.30) | 3.47 (3.42–3.52) | 1.80 |
| 100k-c50 | msg/s | 1,685 (1,661–1,711) | 5,649 (5,176–5,670) | 6,676 (6,618–6,733) | 3.96 |
| 100k-c50 | CPU ms/msg | 0.734 (0.677–0.749) | 0.241 (0.240–0.257) | 0.208 (0.206–0.211) | 3.52 |
| 100k-c50 | p99 ms | 50.53 (50.34–54.01) | 16.57 (16.42–23.54) | 13.98 (13.79–14.11) | 3.61 |
| 5m-c10 | msg/s | 45.65 (45.39–46.27) | 268 (262–270) | 279 (275–281) | 6.12 |
| 5m-c10 | CPU ms/msg | 26.10 (25.68–26.21) | 6.44 (6.39–6.52) | 6.16 (6.07–6.31) | 4.23 |
| 5m-c10 | p99 ms | 321 (302–329) | 55.45 (54.63–56.79) | 53.74 (53.30–53.85) | 5.97 |
| starttls-1msg-c50 | msg/s | 1,923 (1,821–1,959) | 2,069 (2,054–2,124) | 2,647 (2,621–2,671) | 1.38 |
| starttls-1msg-c50 | CPU ms/msg | 0.668 (0.600–0.701) | 0.628 (0.612–0.641) | 0.439 (0.432–0.442) | 1.52 |
| starttls-1msg-c50 | p99 ms | 7.66 (7.14–8.26) | 7.62 (6.76–8.35) | 5.46 (5.32–5.83) | 1.40 |
| 2k-c50-noop50 | msg/s | 3,227 (3,190–3,243) | 5,440 (5,356–5,649) | 7,188 (7,158–7,249) | 2.23 |
| 2k-c50-noop50 | CPU ms/msg | 0.344 (0.343–0.349) | 0.199 (0.194–0.203) | 0.152 (0.151–0.154) | 2.26 |
| 2k-c50-noop50 | p99 ms | 23.35 (23.15–23.70) | 17.48 (17.09–17.96) | 13.38 (13.26–13.52) | 1.75 |
| 2k-c50-realistic | msg/s | 1,973 (1,954–1,988) | 2,587 (2,543–2,601) | 3,691 (3,659–3,753) | 1.87 |
| 2k-c50-realistic | CPU ms/msg | 0.612 (0.598–0.625) | 0.533 (0.531–0.541) | 0.418 (0.412–0.420) | 1.47 |
| 2k-c50-realistic | p99 ms | 43.86 (43.35–44.26) | 36.43 (36.27–38.51) | 27.36 (25.95–27.77) | 1.60 |
| 2k-1msg-c50 | ELD p99 ms | 2.30 (2.07–2.35) | – | 2.58 (2.50–4.12) | |
| 5m-c10 | ELD p99 ms | 54.13 (52.88–67.59) | – | 8.09 (7.01–8.56) | |
| starttls-1msg-c50 | ELD p99 ms | 2.12 (2.08–2.72) | – | 2.82 (2.27–3.15) | |
| 2k-1msg-c50 | peak RSS MB | 298 (293–300) | – | 1,385 (1,322–1,420) | |
| 5m-c10 | peak RSS MB | 537 (512–547) | – | 433 (403–497) | |
| starttls-1msg-c50 | peak RSS MB | 254 (239–293) | – | 834 (783–859) | |
| idle-5000 | RSS KB/conn | 18.12 (17.71–19.65) | 22.92 (21.10–23.26) | 21.81 (20.96–24.00) | 0.83 |

### Outbound (2,000 queued 4 KB messages to a sink process, 10 connections)

| target | msg/s | CPU ms/msg |
| --- | --- | --- |
| v3.4.2 (disk queue, no fsync, one connection per message) | 3,264 (3,167–3,378) | 0.525 (0.520–0.555) |
| v4, FS queue, fsync on (the product default) | 808 (781–813) | 1.23 (0.964–1.27) |
| v4, FS queue, fsync off (bench only: like for like with v3) | 7,134 (6,614–7,147) | 0.297 (0.285–0.303) |
| v4, memory queue | 5,853 (5,828–5,856) | 0.211 (0.210–0.216) |

With the same durability as v3, v4 drains 2.2× faster at 0.57× the CPU per message. With fsync on, each completion
waits for an F_FULLFSYNC of the queue directory.

### Inbound to mailbox (SMTP → FS queue → deliver → store-sqlite + blob-pack, 2 store processes, 50 sessions, 4 KB, 10 s)

| accounts | queue fsync | SMTP accepted msg/s | delivered msg/s | CPU ms per delivered message |
| --- | --- | --- | --- | --- |
| 1 | on | 321 (297–329) | 246 (234–249) | 2.66 (2.59–2.71) |
| 8 | on | 309 (295–323) | 226 (219–254) | 3.33 (2.97–3.52) |
| 1 | off (diagnostic) | 2,852 (2,046–2,872) | 1,116 (785–1,147) | 1.25 (1.25–1.27) |
| 8 | off (diagnostic) | 2,725 (2,366–3,163) | 1,091 (767–1,127) | 1.41 (1.38–1.45) |

Before: 99 / 97 delivered msg/s at 5.2 / 5.9 ms CPU (fsync on).

### IMAP on a 100k-message mailbox, imaptest

Every 08 §10 M4 budget passes before and after (SELECT 11.9 ms, `UID FETCH 1:* (FLAGS)` longest block 2.1 ms median
of runs, SEARCH SUBJECT 41 ms, BODY 16 ms). Idle authenticated session 8.75 (8.75–8.75) KB RSS, 21.94 (21.94–21.94) KB heap
(before 10.3 / 24.8; 11-28: 17.9–18.5 KB heap). imaptest stress (10 clients, 300 s): 4,873 (4,873–4,873) commands/s, 0 errors.

## Final Mac run, every fix (bench/results/2026-12-02T01-32-15-710Z)

All fixes up to c7e269f. Noisier than the run above: another agent's Docker bench ran at the same time (load
average 4–16; `machine.json`). Raw: [results/after2/](results/after2/).

| area | scenario | v3 | v4 |
| --- | --- | --- | --- |
| SMTP | 2k-lockstep msg/s, CPU ms/msg | 5,667 (4,125–6,209), 0.194 (0.174–0.237) | 11,695 (11,243–13,782), 0.097 (0.083–0.102) |
| SMTP | 2k-1msg msg/s, CPU ms/msg, peak RSS MB | 3,482 (3,468–3,723), 0.305 (0.290–0.310), 286 (278–290) | 6,511 (6,447–7,115), 0.176 (0.161–0.179), 477 (441–483) |
| SMTP | 5m-c10 msg/s, CPU ms/msg (per MB) | 43.93 (36.09–46.03), 26.91 (25.67–29.66) | 453 (255–470), 4.33 (4.18–5.46) (0.87) |
| SMTP | STARTTLS 1msg msg/s, CPU ms/msg | 1,776 (1,227–1,911), 0.719 (0.663–0.869) | 2,529 (1,454–2,721), 0.440 (0.409–0.543) |
| SMTP | realistic msg/s, CPU ms/msg | 1,846 (1,455–1,974), 0.653 (0.612–0.660) | 3,437 (3,285–3,813), 0.418 (0.392–0.444) |
| SMTP | idle-5000 RSS KB/conn | 18.25 (16.47–19.06) | 22.74 (17.40–24.29) |
| Outbound | FS queue fsync on / off, msg/s | 2,546 (1,351–3,326) (no fsync) | 827 (789–935) / 6,629 (6,211–7,119) |
| Mailbox | 1 / 8 accounts delivered msg/s, fsync on | – | 264 (169–276) / 186 (163–230) |
| Mailbox | 1 / 8 accounts delivered msg/s, queue fsync off | – | 985 (331–1,069) / 946 (344–1,194) |
| IMAP 100k | SELECT ms, FETCH FLAGS block ms (median of runs) | – | 13.19 (12.32–13.66), 2.58 (2.38–19.99) |
| IMAP | idle authenticated session heap KB | – | 20.53 (20.53–20.53) (11-28: 17.9–18.5; baseline 24.8) |
| imaptest | stress cmd/s, errors | – | 2,680 (2,680–2,680), 0 |

## Linux (EC2), the same suite, 2026-12-02 00:19–01:01 UTC

Two c7i.4xlarge in one cluster placement group (us-east-2a): the servers on one (Intel Xeon Platinum 8488C, 16
vCPU, 31 GiB, Ubuntu 24.04, kernel 7.0.0-1018-aws, Node 24.22.1, gp3 data volume 6,000 IOPS / 400 MB/s, ext4), the
load generator on the other (`node bench/suite.ts --loadgen …`). The code is batch 1 (7856bd4 plus the EC2 runner):
without the wire timer, DATA scanner and codec fixes. Raw: [results/ec2-suite/](results/ec2-suite/).

### SMTP inbound (5 repetitions, median (min–max))

| scenario | v3 msg/s | v4 msg/s | v4/v3 | v3 CPU ms/msg | v4 CPU ms/msg | v3/v4 | v3 p99 ms | v4 p99 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2k-lockstep-c50 | 3,076 (3,040–3,124) | 6,278 (6,116–6,391) | 2.04 | 0.373 (0.365–0.382) | 0.200 (0.196–0.207) | 1.86 | 30.65 (29.91–30.89) | 18.07 (17.47–18.40) |
| 2k-pipelined-c50 | 1,226 (1,226–1,227) | 7,306 (7,111–7,365) | 5.96 | 0.492 (0.487–0.499) | 0.177 (0.172–0.180) | 2.78 | 44.07 (43.99–44.43) | 15.48 (15.26–15.77) |
| 2k-1msg-c50 | 1,228 (1,225–1,245) | 1,793 (1,727–1,822) | 1.46 | 0.938 (0.933–0.948) | 0.680 (0.668–0.700) | 1.38 | 8.39 (8.33–8.60) | 9.26 (9.13–9.32) |
| 100k-c50 | 846 (835–852) | 3,243 (3,218–3,288) | 3.83 | 1.55 (1.51–1.60) | 0.470 (0.463–0.478) | 3.31 | 109 (108–110) | 34.55 (33.89–34.90) |
| 5m-c10 | 25.81 (25.69–25.93) | 141 (139–143) | 5.47 | 51.31 (50.78–51.69) | 14.25 (14.16–14.38) | 3.60 | 607 (591–615) | 114 (112–116) |
| starttls-1msg-c50 | 632 (621–643) | 760 (741–767) | 1.20 | 2.17 (2.12–2.23) | 1.52 (1.50–1.56) | 1.43 | 13.39 (12.89–14.36) | 12.36 (11.87–13.04) |
| 2k-c50-noop50 | 1,518 (1,510–1,567) | 3,414 (3,359–3,459) | 2.25 | 0.771 (0.750–0.776) | 0.349 (0.342–0.354) | 2.21 | 62.52 (60.51–62.71) | 28.57 (27.47–28.88) |
| 2k-c50-realistic | 862 (846–869) | 1,125 (1,118–1,139) | 1.30 | 1.42 (1.38–1.43) | 1.30 (1.27–1.31) | 1.09 | 108 (107–110) | 82.46 (81.45–82.96) |
| idle-5000 RSS KB/conn | 16.25 (16.10–16.74) | 23.24 (21.89–23.78) | | | | | | |

v4 is ahead everywhere except the 2k-1msg p99 (9.3 vs 8.4 ms) and RSS per idle connection. Two noop50 v4 runs failed
to start (EADDRINUSE: the instance's ephemeral port range then included the bench ports; fixed in user-data.sh).

### Outbound, mailbox, IMAP on Linux

| area | scenario | v3 | v4 |
| --- | --- | --- | --- |
| outbound | FS queue fsync on (v3: no fsync), msg/s | 221 (221–222) | 1,347 (1,295–1,387) |
| outbound | FS queue fsync off, msg/s | – | 3,192 (2,931–3,222) |
| outbound | memory queue, msg/s | – | 2,659 (2,653–2,715) |
| mailbox | 1 / 8 accounts, delivered msg/s, fsync on | – | 311 (306–317) / 296 (282–308) |
| mailbox | 1 / 8 accounts, delivered msg/s, queue fsync off | – | 479 (474–493) / 411 (372–428) |
| mailbox | CPU ms per delivered message, 1 account, fsync on / off | – | 2.33 (2.29–2.48) / 2.17 (2.13–2.20) |
| IMAP 100k | SELECT / FETCH 1:* FLAGS / SEARCH SUBJECT, wall ms | – | 24.51 (24.21–24.90) / 372 (364–407) / 74.45 (72.38–80.54) |
| IMAP 100k | FETCH 1:* FLAGS longest block (median of runs) | – | 5.12 (2.82–6.95) (budget 5: missed) |
| imaptest | stress, 10 clients, 300 s | – | 749 (749–749) cmd/s, 0 errors |

v3 drains its queue at 221 msg/s here: it opens one connection per message, and the sink is on the same box (the
suite's outbound area runs locally; the comparison below puts the sink on the load generator).

**Mailbox target on Linux: not met.** Delivery runs in one process (`nodes=0`): SMTP, the deliver worker, message
indexing and the blob catalog share one event loop, and this CPU is ~1.75× slower per core than the M4 Pro (2.2 vs
1.25 ms CPU per message with the queue's fsync off). That process saturates at ~480 msg/s; with fsync on (gp3:
~1 ms per flush) 311/296. `nodes > 0` does not help yet: at start, workers race for the directory database
("database is locked") and for the store processes' sockets (EADDRINUSE), one worker restarts, and with 2–4 workers
delivery ran at 600–760 msg/s on the Mac (below one process), the blob catalog being shared. Levers, in order: the
multi-worker start races (haraka/store-sqlite, auth); main-process CPU per message (message indexing 16 %, RPC codec
12 % → fixed P13, directory queries 9 %, blob catalog 7 % with event-loop blocks, Findings 4–5).

## Memory with workers (2026-12-02, p-perf3)

On EC2 the 16-worker relay rows peaked at 3.7 GB (Postfix 214 MB): ~230 MB per worker. Measured in a Linux container
on the Mac (`node:24.22.1-bookworm-slim`, the relay instance of bench/ec2: `smtp`, `outbound`, the relay plugin; 4
workers; 50 sessions of 100 × 2 KB messages for 12 s; anonymous memory per process from `/proc/<pid>/smaps_rollup`, as
the EC2 cgroup `anon`), with heap snapshots of a loaded worker:

| per worker | idle | peak under load |
| --- | --- | --- |
| before | ~110 MB | 190–260 MB |
| after P17–P19 | ~80 MB | 100–125 MB |

The 4 workers and the supervisor together: idle 554 → ~414 MB, peak ~1,000 → ~560 MB; CPU per message 3.1 → 2.9 ms
at the same rate. Where a worker's memory goes:

- **The young generation** (fixed, P17): a forced-GC heap snapshot under load holds 62 MB of live objects; the rest
  of the ~230 MB was V8's young generation, sized for one process per machine. `--max-semi-space-size=8` for workers.
- **Outbound deadline timers** (fixed, P18): 6,300 live `AbortSignal.timeout` timers per worker 10 s into the load,
  each alive 9 minutes after its attempt.
- **Code loaded but not used** (partly fixed, P19): loading `packages/kernel/haraka/src/cli.ts` costs ~91 MB of anonymous
  memory per process, the packages a relay worker uses ~47 MB. `@haraka/mailauth` was ~25 MB of the difference; it
  now loads only for its plugins. Of the rest, the store service (imported by every server, used only with `store`
  in `services`) pulls in `@haraka/dav`, `@haraka/groupware`, the Postgres and S3 drivers. Not changed: lazy imports
  in the service composition are s-server's design.
- **TypeScript type stripping** (not ours to fix here): Node loads its stripper (amaro, a 3.7 MB source plus WASM
  memory) in every process that strips a `.ts` file: ~25 MB per process, 16 workers plus store and search processes.
  The official image runs the `.ts` sources. A warm Node compile cache skips it (`NODE_COMPILE_CACHE`: 165 → 140 MB RSS
  per process, start 430 → 230 ms), but the daemon is usually killed rather than exited, and Node writes the cache at
  exit; the image would need `NODE_COMPILE_CACHE` on a writable path plus `module.flushCompileCache()` after start.
  Owner: bundle (and s-server for the flush).
- What remains per idle worker (~80 MB): Node itself (~9 MB), the stripper (~25 MB) and the server's code and heap
  (~45 MB, 21 MB of it module source text). Postfix runs one small C process per connection; a Node worker will not
  get near that.

## Mailbox delivery with workers (2026-12-02, p-perf4)

`bench/mailbox/run.ts --accounts 8 --store-processes 4` in a `node:24.22.1-bookworm-slim` container on this shared Mac
(12 Docker CPUs, the load generator in the same container), 3 rounds each, interleaved, median (CPU per delivered
message: the server and every process it starts). Before: 6d75c95; after: P23 (the supervisor indexes FTS5 for all
workers) and P24 (no catalog write lock for a new blob).

| setting | delivered msg/s before | after | CPU ms/msg before | after |
| --- | --- | --- | --- | --- |
| `nodes=1`, FTS5 | 668 | 629 | 2.43 | 2.26 |
| `nodes=4`, FTS5 | 985 | 1,232 | 3.70 | 3.35 |
| `nodes=16`, FTS5 | 537 | 935 | 10.0 | 5.9 |
| `nodes=4`, `search = none` | 1,190 | 1,165 | 3.14 | 2.85 |

CPU profiles (`--cpu-prof`, `search = none`, 1 vs 4 workers, per delivered message) show what still grows with the
number of workers, in each worker: blob-pack's `commitBatch` transactions (29 → 153 µs: each worker commits its own
small batches to the one catalog file), socket writes (`writeUtf8String` 44 → 222 µs: RPC lines to the store
processes, written one call at a time instead of coalesced), and the FS queue's file calls (open, read, close, unlink,
fsync: ~70 → ~450 µs; each partition syncs its own directory). In the store processes `#commit` grows 655 → 914 µs.
Not changed yet: corking the store RPC sockets per loop turn, and one catalog writer for blob-pack, are the next
levers.

Store-service imports (P22), idle anonymous memory of one process, 4 starts each, median: relay instance 92 → 88.5 MB,
mailbox instance 91 → 84.5 MB.

## EC2 with every fix of 2026-12-02 (run hv4b-20261202T131737Z, v4 at 7af3e79)

Against the last v4 run before the fixes of that day (hv4b-20261202T042105Z, 2abaa85; 3 repetitions each, different
instance pairs): relay 2,731 → 2,436 accepted msg/s, 2.75 → 3.17 ms CPU per message, 3.7 → 1.8 GB peak; STARTTLS
2,106 → 1,845, 5.07 → 6.11 ms, 4.1 → 1.9 GB; drain 8,666 → 8,071 msg/s, 3.2 → 1.8 GB; without fsync relay 7,738 →
7,031. Mailbox (16 workers, 4 store processes, FTS5): 518 → 818 delivered msg/s (1 account), 645 → 1,073 (8 accounts),
CPU 9.8 → 7.0 and 11.1 → 7.8 ms. IMAP daemon (16 workers): 739 → 673 commands/s, 1 → 0 errors, CPU 10.9 → 12.0 ms.

The memory halved (P17–P19, P22, P26). The relay rows lost 10–20 % of their rate and gained 15–20 % CPU per message.
IMAP now asks the store for the `\Recent` mark at SELECT and at each announcement of new mail (P20): one RPC more per
SELECT, which imaptest repeats constantly.

## EC2 follow-up: `haraka-v4-nofsync` mailbox and relay semi-space check (run hv4b-20261202T173952Z, v4 at b1a568e)

3 repetitions each on a fresh `2 × c7i.4xlarge` pair (30 min, USD 0.71). Raw samples in
[results/ec2-compare/samples-hv4b-20261202T173952Z.jsonl](results/ec2-compare/samples-hv4b-20261202T173952Z.jsonl).

**Mailbox with `queue.ini` and `store.ini` `fsync = false` (FTS5 on, 4 store processes):**

| setting | row | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| `nodes=cpus` (16), `sp=4` | `mailbox-1` | 1,615 (1,582–1,618) | 1,462 (1,443–1,476) | 66.1 (63.8–70.5) | 7.38 (7.16–7.38) | 2,413 (2,408–2,474) |
| `nodes=cpus` (16), `sp=4` | `mailbox-8` | 1,826 (1,772–1,832) | 1,661 (1,617–1,670) | 62.2 (61.2–65.8) | 8.20 (8.14–8.61) | 2,386 (2,380–2,401) |
| `nodes=4`, `sp=4` | `mailbox-1` | 2,076 (2,044–2,110) | 1,902 (1,872–1,938) | 51.2 (50.8–52.9) | 3.20 (3.06–3.25) | 1,582 (1,547–1,596) |
| `nodes=4`, `sp=4` | `mailbox-8` | 1,848 (1,809–1,862) | 1,694 (1,661–1,701) | 51.8 (50.8–54.0) | 4.05 (3.99–4.12) | 1,462 (1,398–1,487) |

Like for like with Stalwart (neither syncs), v4 beats Stalwart on 1-account delivery (1,462 at 16 workers and 1,902 at
4 workers vs Stalwart's 1,263 msg/s). On 8 accounts Stalwart stays far ahead (7,125 vs 1,661–1,694 msg/s) and uses less
CPU (1.62 vs 4.05–8.20 ms/msg). Four workers beat 16 on both rows, with half the CPU per message and ~900 MB less
memory, because 16 workers contend on the blob-pack catalog and store RPCs.

**Relay semi-space check (same instance pair, `haraka-v4`, durable default vs `HARAKA_NODE_OPTIONS=--max-semi-space-size=64`):**

| row | default (P17: 8 MB) | `--max-semi-space-size=64` | diff |
| --- | --- | --- | --- |
| `relay-2k-c50` accepted | 2,441 (2,439–2,447) | 2,350 (2,345–2,375) | −3.7 % |
| `relay-2k-c50` CPU / peak MB | 3.05 ms / 1,756 MB | 3.52 ms / 2,156 MB | +15 % CPU, +400 MB |
| `relay-2k-1msg-starttls-c50` accepted | 1,877 (1,877–1,889) | 1,766 (1,728–1,781) | −5.9 % |
| `relay-2k-1msg-starttls-c50` CPU / peak MB | 5.86 ms / 1,894 MB | 6.59 ms / 2,523 MB | +12 % CPU, +629 MB |
| `outbound-drain` msg/s | 8,830 (8,628–9,149) | 8,681 (8,421–8,889) | −1.7 % |
| `outbound-drain` CPU / peak MB | 1.21 ms / 1,767 MB | 1.23 ms / 2,442 MB | +2 % CPU, +675 MB |

**Verdict:** P17 (`--max-semi-space-size=8`) did **not** cause the 11 % relay drop between `042105Z` (2,731 msg/s) and
`131737Z` (2,436 msg/s) — raising semi-space to 64 MB made every relay row *slower* (−3.7 % plain, −5.9 % STARTTLS,
−1.7 % drain), cost 12–15 % more CPU, and added 400–675 MB of memory. `outbound-drain` recovered on this instance pair
(8,071 → 8,830 msg/s, above `042105Z`'s 8,666), while `relay-2k-c50` (2,441 vs 2,436) and `STARTTLS` (1,877 vs 1,845)
reproduced `131737Z` closely (~11 % below `042105Z`). The remaining ~11 % gap from `042105Z` is not P17; the only
relay-path code change in `2abaa85..7af3e79` is P18 (an `AbortController` + `setTimeout`/`clearTimeout` per outbound
attempt replacing `AbortSignal.timeout`), alongside instance-pair / gp3 fsync variance (~20.8 vs ~18.2 ms p50).

## EC2 verification: Levers 1–3 + compiled `dist/*.js` (run hv4b-20261202T221308Z, v4 at 4d7ee76d)

3 repetitions each on a fresh `2 × c7i.4xlarge` pair (55 min, USD 1.30; `USE_DIST=1` running compiled `dist/*.js` with
zero runtime `.ts` stripping, per-store-process sharded `blob-pack`, combined binary `appendRaw` RPC, and sharded
supervisor FTS5 pool). Raw samples in
[results/ec2-compare/samples-hv4b-20261202T221308Z.jsonl](results/ec2-compare/samples-hv4b-20261202T221308Z.jsonl).

**Relay, STARTTLS, outbound drain (`nodes=16`, compiled `dist/*.js`) vs `131737Z` (`src/*.ts`):**

| server | row | accepted / drain msg/s | delivered msg/s | CPU ms/msg | peak MB | vs `131737Z` |
| --- | --- | --- | --- | --- | --- | --- |
| `haraka-v4` | `relay-2k-c50` | 2,757 (2,681–2,768) | 2,615 (2,561–2,644) | 2.71 | 1,589 | +13 % rate, −15 % CPU, −198 MB |
| `haraka-v4-nofsync` | `relay-2k-c50` | 7,747 (7,734–7,803) | 7,394 (7,391–7,419) | 1.88 | 1,892 | +10 % rate, −10 % CPU, −192 MB |
| `haraka-v4` | `relay-2k-1msg-starttls-c50` | 2,175 (2,157–2,199) | 2,059 (2,056–2,101) | 4.88 | 1,939 | +18 % rate, −20 % CPU, +24 MB |
| `haraka-v4-nofsync` | `relay-2k-1msg-starttls-c50` | 3,092 (3,083–3,096) | 2,951 (2,918–2,955) | 4.35 | 1,904 | +21 % rate, −20 % CPU, −93 MB |
| `haraka-v4` | `outbound-drain` | 9,355 (9,246–9,602) | 20,000 (2.14 s) | 1.05 | 1,444 | +16 % rate, −17 % CPU, −337 MB |
| `haraka-v4-nofsync` | `outbound-drain` | 15,072 (13,459–15,420) | 20,000 (1.33 s) | 1.07 | 1,448 | +30 % rate, −20 % CPU, −319 MB |

**Mailbox 1 and 8 accounts (FTS5 sharded to match `store_processes`, compiled `dist/*.js`):**

| topology | server | row | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `n8-sp8` | `haraka-v4` | `mailbox-1` | 1,981 (1,942–2,006) | 1,655 (1,623–1,672) | 52.2 | 2.70 | 1,296 |
| `n8-sp8` | `haraka-v4-nofsync` | `mailbox-1` | 9,102 (9,071–9,234) | 3,110 (3,091–3,113) | 16.4 | 1.98 | 2,705 |
| `n8-sp8` | `haraka-v4` | `mailbox-8` | 2,132 (2,074–2,203) | 1,964 (1,896–2,031) | 43.8 | 3.15 | 1,511 |
| `n8-sp8` | `haraka-v4-nofsync` | `mailbox-8` | 4,316 (4,262–4,421) | 3,974 (3,925–4,028) | 26.4 | 3.12 | 1,629 |
| `n4-sp4` | `haraka-v4` | `mailbox-1` | 1,534 (1,450–1,562) | 1,306 (1,250–1,346) | 70.8 | 2.12 | 898 |
| `n4-sp4` | `haraka-v4-nofsync` | `mailbox-1` | 7,148 (7,130–7,208) | 3,150 (3,099–3,297) | 17.2 | 1.61 | 1,747 |
| `n4-sp4` | `haraka-v4` | `mailbox-8` | 1,492 (1,464–1,543) | 1,337 (1,311–1,422) | 67.6 | 2.49 | 890 |
| `n4-sp4` | `haraka-v4-nofsync` | `mailbox-8` | 4,372 (4,310–4,676) | 4,018 (3,952–4,086) | 24.1 | 2.40 | 1,592 |
| `n16-sp8` | `haraka-v4` | `mailbox-1` | 1,958 (1,891–1,960) | 1,768 (1,742–1,800) | 57.7 | 3.81 | 2,078 |
| `n16-sp8` | `haraka-v4-nofsync` | `mailbox-1` | 8,771 (8,732–8,827) | 2,925 (2,904–2,949) | 19.1 | 2.77 | 2,786 |
| `n16-sp8` | `haraka-v4` | `mailbox-8` | 1,817 (1,805–1,904) | 1,674 (1,652–1,753) | 47.4 | 4.57 | 2,118 |
| `n16-sp8` | `haraka-v4-nofsync` | `mailbox-8` | 4,450 (4,289–4,544) | 4,053 (3,946–4,172) | 31.7 | 3.49 | 3,141 |

**IMAP stress (`nodes=16`, `sp=4`, compiled `dist/*.js`):** 671 (617–675) commands/s, 0 errors, 10.7 (10.6–11.6)
ms CPU/command (was 12.0, −11 %), peak 2,011 (1,989–2,017) MB (was 2,829 MB, −818 MB across 25 processes).

Levers 1–3 roughly doubled mailbox delivery across the board: durable 1-account 818 → 1,655 msg/s (`n8-sp8`, 1.31×
non-syncing Stalwart), durable 8-account 1,073 → 1,964 msg/s, `nofsync` 1-account 1,462 → 3,110 msg/s (`n8-sp8`,
2.46× Stalwart; 3,150 at `n4-sp4` matching Stalwart's 1.61 ms/msg CPU), `nofsync` 8-account 1,661 → 3,974–4,053 msg/s
(2.4× previous, 0.56–0.57× Stalwart's 7,125), while cutting CPU per message 59–73 % and peak memory 740–879 MB at
`n8-sp8`. Compiled `dist/*.js` also cut relay/drain memory by 192–337 MB, IMAP memory by 818 MB, and relay/STARTTLS/drain
CPU by 10–20 %, recovering all of the earlier `042105Z`→`131737Z` relay gap and setting new highs on every relay row.

## EC2 verification: perf-storage, perf-ingest, perf-r2 and `direct_local` (run hv4b-20261203T143548Z, v4 at f3af5522)

3 repetitions each on a fresh `2 × c7i.4xlarge` pair (51 min, USD 1.21; `USE_DIST=1`), 57/57 samples, 0 errors, 0
undelivered. `direct_local` rows: `DIRECT_LOCAL=1` (`deliver.ini [main] direct_local = true`). Raw samples in
[results/ec2-compare/samples-hv4b-20261203T143548Z.jsonl](results/ec2-compare/samples-hv4b-20261203T143548Z.jsonl).

**Relay, STARTTLS, outbound drain (`nodes=16`):**

| server | row | delivered / drain msg/s | CPU ms/msg | peak MB | vs `221308Z` |
| --- | --- | --- | --- | --- | --- |
| `haraka-v4` | `relay-2k-c50` | 2,612 (2,585–2,660) | 2.45 | 1,323 | 0 % rate, −10 % CPU, −266 MB |
| `haraka-v4-nofsync` | `relay-2k-c50` | 8,471 (8,417–8,475) | 1.65 | 1,750 | +15 % rate, −12 % CPU, −142 MB |
| `haraka-v4` | `relay-2k-1msg-starttls-c50` | 2,174 (2,155–2,176) | 4.44 | 1,809 | +6 % rate, −9 % CPU, −130 MB |
| `haraka-v4-nofsync` | `relay-2k-1msg-starttls-c50` | 3,093 (3,082–3,101) | 4.05 | 1,903 | +5 % rate, −7 % CPU, −1 MB |
| `haraka-v4` | `outbound-drain` | 7,971 (7,564–8,061) | 0.929 | 1,240 | −15 % rate, −12 % CPU, −204 MB |
| `haraka-v4-nofsync` | `outbound-drain` | 14,771 (13,957–15,244) | 0.937 | 1,267 | −2 % rate, −13 % CPU, −181 MB |

**Mailbox 1 and 8 accounts (FTS5 sharded to match `store_processes`):**

| topology | server | row | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB | change |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `n8-sp8` | `haraka-v4` | `mailbox-1` | 2,128 (2,081–2,139) | 1,867 (1,832–1,874) | 49.7 | 2.28 | 1,291 | +13 % rate, −15 % CPU vs `221308Z` |
| `n8-sp8` | `haraka-v4` | `mailbox-8` | 2,120 (2,112–2,201) | 1,956 (1,947–2,029) | 58.1 | 3.01 | 1,359 | 0 % rate, −4 % CPU vs `221308Z` |
| `n8-sp8` | `haraka-v4-nofsync` | `mailbox-1` | 10,091 (9,953–10,197) | 3,703 (3,678–3,714) | 14.3 | 1.74 | 2,352 | +19 % rate, −12 % CPU vs `221308Z` |
| `n8-sp8` | `haraka-v4-nofsync` | `mailbox-8` | 5,325 (4,864–5,496) | 4,899 (4,476–5,044) | 23.2 | 2.53 | 1,968 | +23 % rate, −19 % CPU vs `221308Z` |
| `n8-sp8-dl` | `haraka-v4` | `mailbox-1` | 1,506 (1,412–1,521) | 1,388 (1,302–1,398) | 55.9 | 1.57 | 1,038 | −26 % rate, −31 % CPU vs queued `n8-sp8` |
| `n8-sp8-dl` | `haraka-v4` | `mailbox-8` | 1,650 (1,366–1,876) | 1,521 (1,256–1,730) | 72.8 | 2.46 | 1,220 | −22 % rate, −18 % CPU vs queued `n8-sp8` |
| `n8-sp8-dl` | `haraka-v4-nofsync` | `mailbox-1` | 3,856 (3,828–3,902) | 3,550 (3,521–3,588) | 30.7 | 1.28 | 1,300 | −4 % rate, −26 % CPU vs queued `n8-sp8` |
| `n8-sp8-dl` | `haraka-v4-nofsync` | `mailbox-8` | 6,389 (5,700–6,494) | 5,854 (5,245–5,966) | 27.0 | 1.99 | 1,993 | +19 % rate, −22 % CPU vs queued `n8-sp8` |
| `n16-sp8-dl` | `haraka-v4` | `mailbox-1` | 1,295 (1,256–1,325) | 1,185 (1,146–1,213) | 68.4 | 2.59 | 1,664 | −37 % rate, +14 % CPU vs queued `n8-sp8` |
| `n16-sp8-dl` | `haraka-v4` | `mailbox-8` | 1,619 (1,307–1,730) | 1,477 (1,199–1,574) | 58.2 | 3.81 | 1,742 | −24 % rate, +26 % CPU vs queued `n8-sp8` |
| `n16-sp8-dl` | `haraka-v4-nofsync` | `mailbox-1` | 3,228 (3,227–3,284) | 2,954 (2,943–3,003) | 36.0 | 1.89 | 1,820 | −20 % rate, +9 % CPU vs queued `n8-sp8` |
| `n16-sp8-dl` | `haraka-v4-nofsync` | `mailbox-8` | 4,287 (3,898–4,649) | 3,902 (3,481–4,244) | 42.2 | 3.17 | 2,286 | −20 % rate, +25 % CPU vs queued `n8-sp8` |

**IMAP stress (`nodes=16`, `sp=4`):** 665 (632–666) commands/s (was 671), 0 errors, 11.8 (11.8–12.4) ms CPU/command (was
10.7, +10 %), peak 1,998 (1,987–2,005) MB (was 2,011).

The queued mailbox path gained 13–23 % on three of four rows at 4–19 % less CPU, and relay, STARTTLS and drain use
7–13 % less CPU and 130–266 MB less memory. `direct_local` always saves CPU (18–31 % at `n8-sp8`) and, without fsync, is
the fastest 8-account setting (5,854 msg/s); with fsync it is slower than the queued path because each of the 50 SMTP
sessions waits for its own synced store commit before its 250 (p50 31.5 vs 22.8 ms, 1 account), while the queued path
accepts after the queue sync and the store groups deliveries. 16 workers lose to 8 with `direct_local` as without it.
The durable drain fell 15 % (9,355 → 7,971 msg/s, all three repetitions below the old minimum) while the `nofsync` drain
held; Findings 13.

## Baseline (before), and comparison with 11-28/29

[results/baseline/summary.md](results/baseline/summary.md). Against the 11-29 run (docs/s-server/STATUS.md, ratios at
load 11–42) v4/v3 ratios were equal or better already before the fixes (2k-lockstep 1.14→1.55 msg/s, 2k-1msg
1.27→1.34, 100k 1.60→3.40). The realistic set runs on v4 now (11-29: every message got 451). Outbound: v3 measured
754 msg/s on 11-29 and 3,264 here (less load); v4 FS 600–870 then and 808–862 now. IMAP 100k: unchanged within noise
(SELECT 13→12 ms, FETCH 209→203 ms). The one regression against 11-28/29: IMAP idle heap per session (+6.5 KB),
half of it fixed (P10).

## Findings

1. **Mailbox delivery ran 4 at a time and walked the queue per attempt** (fixed, P7, P8).
2. **SMTP: config reads were a third of the CPU per message** (fixed, P9). v3 pays the same (it is v3's code path);
   an upstream haraka-config change (cache a missing file's state; its watcher already sees the file appear) would
   help v3 too.
3. **On macOS every durable step is a device flush.** Node's fsync is F_FULLFSYNC (DECISIONS P6): ~290/s for the whole
   disk, shared with every process on the machine. The mailbox path needs at least one per accepted message (the
   queue file), plus grouped ones for the queue directory, the blob segment and the queue completion: 300–330 msg/s
   accepted and ~240 delivered is that bound, not v4's code (with the queue's fsync off the same path delivers 1,100
   msg/s at 1.25 ms CPU). The EC2 run measures it on Linux with fsync on.
4. **blob-pack's catalog blocks the event loop 10–50 ms at a time** (2026-12-02, P28: with store processes the
   checkpoints run in a store process and lock waits on timers; blocks over 5 ms per run 44 → 13 in a Linux container).
   Was: in the SMTP/deliver process: its SQLite commits
   (`synchronous=NORMAL`, `checkpoint_fullfsync=ON`) run auto-checkpoints with two F_FULLFSYNCs inline (`#tx`, 192–251
   blocks of 11–52 ms in a 10 s mailbox profile). Not fixed: the checkpoint must stay durable; moving it to the store
   process (which already runs the segment fsyncs) is the lever. Owner: blob-pack.
5. **Directory lookups: ~30 SQLite queries per delivered message** (fixed 2026-12-02, P27: 29.1 → 0.01 statements,
   the rest from memory until the file changes; was: (domain ×8, principal by email ×4.5, its emails and
   memberships ×5.5 each; ~9 % of the server's CPU at 1,100 msg/s). Not fixed: a per-process cache needs
   invalidation across worker processes. Owner: auth.)
6. **Peak RSS under connection churn** (fixed in batch 2): every closed session was retained 30 s by an uncleared
   timer; at 6,800 sessions/s the heap climbed to 1.1 GB with a 205 ms major-GC pause. Now a 90–205 MB sawtooth.
7. **5 MB DATA** (fixed in batch 2): 1.23 → 0.84 ms CPU per MB.
8. **Idle RSS per connection 21.8 KB** (v3 18.1, budget 8): RSS without a forced GC. Heap retained per idle session
   after a full GC is 8.8 KB (heap snapshot, 3,000 sessions; s-server measured 7.8 KB on 11-29): ~21 plain objects,
   12 closure contexts, the socket, engine and session objects. Not changed.
9. The suspects named in the task: protocol tracing costs one `isLevelEnabled` per chunk when the level is above
   `protocol`; the default log level `info` (the bench runs `warn`, as 05 does) costs +10 % CPU per message with one
   message per session (the per-session connect/close lines) and +3–6 % on reused sessions (2 runs each, 2026-12-01); `assertLineSafe` runs only on outbound client commands (one regex per command); sharing rights on the
   IMAP hot paths: no regression in the 100k numbers; the caps/budget accounting: not visible in the profiles (the
   per-address connection cap only mattered to the harness, DECISIONS P3).
10. **CPU per mailbox message grows with workers** (EC2, run hv4b-20261202T052246Z): 2.4 ms with one process, 3.8
    with 4 workers, 5.8 with 8, 9.8 with 16; 16 workers deliver less than 4. In a container, 8 workers used 1.8× the
    worker CPU and 1.7× the store-process CPU of one process for the same messages: each process commits smaller
    groups (store-sqlite `#commit`, blob-pack catalog `#tx`, the FS queue's directory syncs) and wakes for less work.
    Not fixed. Owners: store-sqlite, blob-pack, queue.
11. **One FTS5 index process per worker** (x-workers gap): at 16 workers, 4.4 ms of the 9.8 ms per message (the
    `search = none` row). One indexer for all workers (the supervisor's shared store) is the lever. Owner: store /
    search-fts5.
12. **IMAP `\Recent` across workers:** with `nodes > 0` two sessions on different workers both see a new message as
    `\Recent` (imaptest: one error per 300 s run; RFC 3501 §2.3.2 gives it to one session). One process: none.
    Owner: imap.
13. **Durable outbound drain −15 % on `f3af5522`** (EC2, run hv4b-20261203T143548Z): 7,971 msg/s (7,564–8,061) against
    9,355 (9,246–9,602) on `4d7ee76d`, at −12 % CPU per message; the `nofsync` drain held (14,771 vs 15,072).
    Cause: `0e40f783` kept one directory handle open for every queue-directory fsync. A/B on one instance pair (run
    hv4b-20261203T154505Z, 6 drains each, order A B C D / D C B A / A B C D): `main` 7,448 msg/s (7,047–7,865); the
    queue files of `8eaabc8e` 8,518 (8,268–8,703); `main` with a handle opened per fsync 8,786 (8,467–9,079);
    `aa14bd36` (the 9,355 tree) 8,615 (8,302–8,811). Fixed: a handle per fsync again. Samples:
    [results/ec2-compare/samples-hv4b-20261203T154505Z.jsonl](results/ec2-compare/samples-hv4b-20261203T154505Z.jsonl).

14. **IMAP stress on `f3af5522` is not slower** (EC2, run hv4b-20261203T175000Z, one instance pair, `nodes=16`, `sp=4`,
    compiled `dist/*.js`, stopped after 5 of 8 runs): `main` at `5bb90c2b` 652 commands/s (649–652), 12.1 ms
    CPU/command (12.09–12.11); `aa14bd36` 611 (610–612), 12.2 (12.23–12.26). The rise from 10.7 to 11.8 ms CPU/command
    between runs hv4b-20261202T221308Z and hv4b-20261203T143548Z came from the different instance pairs. Samples:
    [results/ec2-compare/samples-hv4b-20261203T175000Z.jsonl](results/ec2-compare/samples-hv4b-20261203T175000Z.jsonl).
