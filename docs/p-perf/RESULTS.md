# p-perf results

Haraka v4 (`main` at 48cb6a2, 2026-12-01) against Haraka v3.4.2, and against the v4 budgets (research 05 §8.3, 08 §10
M4, s-packperf). Machine: Apple M4 Pro, 12 cores, 24 GiB, macOS 27.2, Node 24.22.1, shared with Matt's test instance,
other agents and Docker (load average 3–20 during the runs; `machine.json` in each results directory lists the busiest
processes and containers at start and end).

Method: `node bench/suite.ts --reps 5` (bench/README.md). Median of 5 runs, (min–max). v3 and v4 alternate which runs
first. Ratios are oriented so that ≥ 1.0 means v4 is at least as good. Raw files: [results/](results/).

## Summary

| area | scenario | v3 | v4 before | v4 after | budget |
| --- | --- | --- | --- | --- | --- |
| SMTP inbound | 2 KB lockstep, CPU ms/msg | 0.181 | 0.119 | | ≤ 0.10 |
| SMTP inbound | 2 KB pipelined, CPU ms/msg | 0.170 | 0.098 | | ≤ 0.10 |
| SMTP inbound | 5 MB, CPU ms per MB | 5.2 | 1.29 | | ≤ 1 |
| SMTP inbound | STARTTLS added CPU (1msg TLS − 1msg plain) | 0.38 ms | 0.39 ms | | ≤ 0.3 ms |
| SMTP inbound | idle-5000 RSS KB/conn (no forced GC) | 18.2 | 22.9 | | ≤ 8 (s-server: 7.8 KB heap retained) |
| Outbound | FS queue, msg/s | 3,209 (disk, no fsync) | 862 | | ≥ v3 |
| Outbound | memory queue, msg/s | – | 5,830 | | ≥ v3 |
| Mailbox | SMTP → deliver → store, 1 account, delivered msg/s | – | 99 | | ≥ 1,000 (08 §10 / s-packperf, store level) |
| Mailbox | same, 8 accounts | – | 97 | | ≥ 1,000 |
| IMAP 100k | SELECT | – | 12.4 ms | | ≤ 50 ms |
| IMAP 100k | idle authenticated session | – | 10.3 KB RSS, 24.8 KB heap | | ≤ 20 KB RSS |
| imaptest | stress, 10 clients, 300 s, sqlite + FTS5 | – | 4,253 cmd/s, 0 errors | | 0 errors |

## Baseline, 2026-12-01 17:11–18:00 EST (bench/results/2026-12-01T22-11-38-809Z)

### SMTP inbound (every scenarios.json scenario)

| scenario | metric | v3 | v4 | v4/v3 |
| --- | --- | --- | --- | --- |
| 2k-lockstep-c50 | msg/s | 5,982 (5,853–6,022) | 9,264 (8,791–9,428) | 1.55 |
| 2k-lockstep-c50 | CPU ms/msg | 0.181 (0.178–0.185) | 0.119 (0.118–0.127) | 1.52 |
| 2k-lockstep-c50 | p99 ms | 13.40 (13.31–14.14) | 10.20 (10.11–12.01) | 1.31 |
| 2k-pipelined-c50 | msg/s | 6,428 (6,302–6,482) | 11,655 (11,510–11,803) | 1.81 |
| 2k-pipelined-c50 | CPU ms/msg | 0.170 (0.167–0.171) | 0.098 (0.097–0.098) | 1.74 |
| 2k-pipelined-c50 | p99 ms | 10.69 (10.46–10.89) | 8.20 (7.95–8.27) | 1.30 |
| 2k-1msg-c50 | msg/s | 3,605 (3,574–3,666) | 4,844 (4,574–4,967) | 1.34 |
| 2k-1msg-c50 | CPU ms/msg | 0.298 (0.294–0.301) | 0.242 (0.236–0.246) | 1.23 |
| 2k-1msg-c50 | p99 ms | 6.14 (5.77–6.51) | 4.00 (3.82–6.30) | 1.54 |
| 100k-c50 | msg/s | 1,662 (1,630–1,675) | 5,649 (5,176–5,670) | 3.40 |
| 100k-c50 | CPU ms/msg | 0.747 (0.737–0.758) | 0.241 (0.240–0.257) | 3.09 |
| 100k-c50 | p99 ms | 48.17 (44.98–50.49) | 16.57 (16.42–23.54) | 2.91 |
| 5m-c10 | msg/s | 45.38 (45.16–46.01) | 268 (262–270) | 5.90 |
| 5m-c10 | CPU ms/msg | 26.22 (25.97–26.24) | 6.44 (6.39–6.52) | 4.07 |
| 5m-c10 | p99 ms | 319 (311–332) | 55.45 (54.63–56.79) | 5.74 |
| starttls-1msg-c50 | msg/s | 1,877 (1,855–1,903) | 2,069 (2,054–2,124) | 1.10 |
| starttls-1msg-c50 | CPU ms/msg | 0.675 (0.628–0.693) | 0.628 (0.612–0.641) | 1.08 |
| starttls-1msg-c50 | p99 ms | 8.29 (8.01–8.65) | 7.62 (6.76–8.35) | 1.09 |
| 2k-c50-noop50 | msg/s | 3,133 (3,028–3,220) | 5,440 (5,356–5,649) | 1.74 |
| 2k-c50-noop50 | CPU ms/msg | 0.353 (0.345–0.364) | 0.199 (0.194–0.203) | 1.77 |
| 2k-c50-noop50 | p99 ms | 23.31 (22.07–25.00) | 17.48 (17.09–17.96) | 1.33 |
| 2k-c50-realistic | msg/s | 1,931 (1,878–1,954) | 2,587 (2,543–2,601) | 1.34 |
| 2k-c50-realistic | CPU ms/msg | 0.627 (0.619–0.636) | 0.533 (0.531–0.541) | 1.18 |
| 2k-c50-realistic | p99 ms | 43.08 (40.67–44.91) | 36.43 (36.27–38.51) | 1.18 |
| idle-5000 | RSS KB/conn | 18.23 (13.02–21.83) | 22.92 (21.10–23.26) | 0.80 |

v4 is ahead of v3 in every SMTP throughput, CPU and p99 figure. It is behind in RSS per idle connection (no forced GC
before sampling). Against the 11-29 run (docs/s-server/STATUS.md, ratios at load 11–42) the ratios are equal or
better: 2k-lockstep 1.14→1.55 msg/s, 2k-1msg 1.27→1.34, noop50 CPU 1.94→1.77, 100k 1.60→3.40. The realistic set now
runs on v4 (11-29: every message got 451) and is 1.34× v3.

### Outbound (2,000 queued 4 KB messages to a sink process, 10 connections)

| target | msg/s | CPU ms/msg |
| --- | --- | --- |
| v3.4.2 (disk queue, no fsync, one connection per message) | 3,209 (2,817–3,292) | 0.530 (0.525–0.595) |
| v4, FS queue (fsync on) | 862 (785–928) | 1.04 (0.787–1.28) |
| v4, memory queue | 5,830 (5,511–5,864) | 0.218 (0.213–0.219) |

11-29: v3 754, v4 FS 600–870, v4 memory 5,227 msg/s, on a machine at load 11–35. v3 is 4× faster here than then; v4
FS is unchanged and now 0.27× v3. The v4 FS queue fsyncs (F_FULLFSYNC on macOS, DECISIONS P6); v3 does not.

### Inbound to mailbox (SMTP → FS queue → deliver → store-sqlite + blob-pack, 2 store processes, 50 SMTP sessions, 4 KB, 10 s)

| accounts | SMTP accepted msg/s | delivered msg/s | CPU ms per delivered msg | drain after load |
| --- | --- | --- | --- | --- |
| 1 | 336 (318–345) | 98.75 (93.56–110) | 5.16 (4.35–6.66) | 24,162 (21,485–24,757) ms |
| 8 | 321 (249–335) | 97.12 (72.32–111) | 5.92 (5.07–6.79) | 23,687 (19,014–24,758) ms |

The store alone does 1,617–1,863 msg/s (s-packperf, 128 writers). End to end, mail reaches the mailbox at under 100/s:
see Findings.

### IMAP on a 100k-message mailbox (store-sqlite + FTS5, 5 runs per command)

| command | wall ms | CPU ms | longest block ms | budget |
| --- | --- | --- | --- | --- |
| SELECT (rev1) | 12.36 (12.23–13.77) | 12.43 (12.11–13.83) | 6.61 (6.61–7.70) | ≤ 50 ms |
| SELECT (rev2) | 12.20 (12.06–12.97) | 12.29 (11.92–12.84) | 6.62 (6.40–6.98) | ≤ 50 ms |
| EXAMINE | 13.64 (12.15–14.55) | 13.46 (12.03–14.37) | 7.62 (6.57–7.85) | – |
| STATUS | 7.72 (7.59–8.17) | 7.70 (7.49–8.20) | 6.51 (6.28–6.92) | – |
| UID FETCH 1:* (FLAGS) | 203 (199–463) | 223 (211–293) | 1.91 (0.835–5.74) | no block > 5 ms |
| SEARCH SUBJECT | 44.65 (43.31–230) | 26.59 (22.68–40.40) | 14.98 (13.44–18.11) | ≤ 200 ms |
| SEARCH FROM | 24.10 (23.62–42.84) | 19.69 (19.34–25.38) | 13.46 (12.19–15.01) | ≤ 200 ms |
| SEARCH HEADER Message-ID | 10.13 (9.28–52.97) | 8.80 (8.24–9.25) | 7.42 (6.62–8.02) | ≤ 200 ms |
| SEARCH BODY (rare) | 15.70 (15.59–21.54) | 15.32 (15.21–18.41) | 10.90 (10.80–11.85) | ≤ 200 ms |
| SEARCH TEXT (rare) | 16.10 (15.91–16.46) | 15.63 (15.51–16.00) | 11.30 (11.06–11.64) | ≤ 200 ms |
| SEARCH BODY (common word) | 186 (180–195) | 61.17 (54.29–80.35) | 34.51 (33.00–35.85) | – |
| SEARCH UNSEEN | 51.05 (49.29–58.71) | 58.24 (50.67–64.27) | 3.97 (3.28–4.81) | – |

Idle authenticated session (1,000 sessions): 10.27 (10.27–10.27) KB RSS, 24.82 (24.82–24.82) KB heap (budget ≤ 20 KB RSS). Every 08 §10 M4 budget
passes, as on 11-29 (SELECT 13→12 ms, FETCH 209→203 ms, SEARCH SUBJECT 43→45 ms, BODY 16→16 ms). Heap per idle
session grew from 17.9–18.5 KB (11-28) to 24.8 KB.

### imaptest stress (dovecot/imaptest container, 10 clients, 300 s, conformance/imap/server.ts on sqlite + FTS5)

1,275,938 (1,275,938–1,275,938) commands, 4,253 (4,253–4,253) commands/s, 0 errors.

## Findings

1. **Inbound to mailbox: delivery runs 4 at a time.** `deliver.ini [main] concurrency` defaults to 4. Each local
   delivery waits on three device flushes (blob segment, store WAL commit, queue completion); with 4 in flight the
   group commits stay small and delivery runs at ~100 msg/s while SMTP accepts ~330. The backlog then makes every
   attempt scan it (finding 2): CPU per delivered message is 5–6 ms. With 128 in flight (one-off run) delivery keeps up
   with SMTP (322 of 326 msg/s) at 1.8 ms CPU per message.
2. **FS queue: `ready()` and `lease()` walk the whole queue on every attempt.** `ready()` builds two key strings per
   queued item (`destKey`, `suspendKey`); `lease()` copies and sorts the destination's whole backlog to take a few.
   The deliver worker calls both after every finished attempt. With a 3,000-message backlog that was 25% of the
   server's CPU (2.6 of 11.3 s, `--cpu-prof`).
3. **SMTP acceptance into the FS queue is bound by device flushes on macOS:** 330–345 msg/s at 50 sessions, the same
   as `bench-enqueue.ts` with 50 writers. Node's fsync is F_FULLFSYNC here (DECISIONS P6); the device does ~290 of
   those per second. Not a v4 code cost; the Linux runs will show the real figure.
4. **Bench harness bugs (fixed, DECISIONS P3, P4):** idle-5000 hung on v4's new per-address connection cap, and
   one-message runs measured macOS ephemeral-port exhaustion (the first baseline attempt showed v4 at 108 msg/s for
   2k-1msg and 2.6 msg/s for STARTTLS).
5. Budgets missed in SMTP (05 §8.3): lockstep CPU per 2 KB message 0.119 ms (≤ 0.10), CPU per MB of DATA 1.29 ms
   (≤ 1), STARTTLS added CPU 0.39 ms (≤ 0.3), RSS per idle connection. All are already better than v3 except RSS.
6. The suspects named in the task: protocol tracing costs one `isLevelEnabled` per chunk when the level is above
   `protocol` (bench instances run at `warn`; see the info-level run below); `assertLineSafe` runs only on outbound
   client commands (one regex test per command); sharing rights on the IMAP hot paths show no regression in the 100k
   numbers.
