# p-perf results

Haraka v4 against Haraka v3.4.2 and against the v4 budgets (research 05 §8.3, 08 §10 M4, s-packperf). Machine: Apple
M4 Pro, 12 cores, 24 GiB, macOS 27.2, Node 24.22.1, shared with Matt's test instance, other agents and Docker (load
average 3–20; `machine.json` in each results directory lists the busiest processes and containers at start and end).

Method: `node bench/suite.ts --reps 5` (bench/README.md). Median of 5 runs, (min–max). v3 and v4 alternate which runs
first. Ratios are oriented so that ≥ 1.0 means v4 is at least as good. "Before" is `main` at 48cb6a2 (2026-12-01
17:11 EST, [results/baseline/](results/baseline/)); "after" is p-perf with the fixes below (2026-12-01 18:46 EST,
[results/after1/](results/after1/)). Linux numbers: [COMPARISON.md](COMPARISON.md) (EC2, two instances).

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
| IMAP 100k | idle authenticated session | – | 10.3 KB RSS, 24.8 KB heap | 8.8 KB RSS, **21.9 KB heap** | ≤ 20 KB RSS (met) |
| imaptest | stress, 10 clients, 300 s, sqlite + FTS5 | – | 4,253 cmd/s, 0 errors | 4,873 cmd/s, 0 errors | 0 errors (met) |

## Fixes (one commit each, on branch p-perf)

| area | cause (found with `--cpu-prof` / heap snapshots) | fix | package | before → after |
| --- | --- | --- | --- | --- |
| Mailbox | 4 local deliveries in flight; each waits on device flushes | default 32 (DECISIONS P7) | deliver, haraka | delivered 99 → 246 msg/s (1 account) |
| Mailbox, outbound | FS queue `lease()` sorted the whole backlog, `ready()` built 2 key strings per item; both per attempt | per-destination lease index (heaps); `ready()` per destination (P8) | queue | fs-store 2.8 s → 0.4 s CPU of 11 s; with queue fsync off 849 → 1,017 msg/s |
| Mailbox | the deliver worker called `ready()` (a full walk) after every attempt; a kick during the pump's tail was lost | refill from known due destinations; re-kick after the pump (P8) | deliver | queue fsync off: 1,017 → 1,123 msg/s, 1.38 → 1.25 ms CPU/msg |
| SMTP | haraka-config re-arms its watcher (`statSync`) on every `get()` of a missing file; v3 plugins (per MAIL) and haraka-results (per transaction) call it | config reads from memory while the file's presence is unchanged (P9) | legacy | CPU/msg −21 to −25 % in every 2 KB scenario |
| IMAP | `mailView()` built ~45 closures per session | methods on a shared prototype (P10) | store | idle session heap 25.5 → 22.5 KB (memory store) |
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
4. **blob-pack's catalog blocks the event loop 10–50 ms at a time** in the SMTP/deliver process: its SQLite commits
   (`synchronous=NORMAL`, `checkpoint_fullfsync=ON`) run auto-checkpoints with two F_FULLFSYNCs inline (`#tx`, 192–251
   blocks of 11–52 ms in a 10 s mailbox profile). Not fixed: the checkpoint must stay durable; moving it to the store
   process (which already runs the segment fsyncs) is the lever. Owner: blob-pack.
5. **Directory lookups: ~30 SQLite queries per delivered message** (domain ×8, principal by email ×4.5, its emails and
   memberships ×5.5 each; ~9 % of the server's CPU at 1,100 msg/s). Not fixed: a per-process cache needs
   invalidation across worker processes. Owner: auth.
6. **Peak RSS under connection churn** (fixed in batch 2): every closed session was retained 30 s by an uncleared
   timer; at 6,800 sessions/s the heap climbed to 1.1 GB with a 205 ms major-GC pause. Now a 90–205 MB sawtooth.
7. **5 MB DATA** (fixed in batch 2): 1.23 → 0.84 ms CPU per MB.
8. **Idle RSS per connection 21.8 KB** (v3 18.1, budget 8): RSS without a forced GC. Heap retained per idle session
   after a full GC is 8.8 KB (heap snapshot, 3,000 sessions; s-server measured 7.8 KB on 11-29): ~21 plain objects,
   12 closure contexts, the socket, engine and session objects. Not changed.
9. The suspects named in the task: protocol tracing costs one `isLevelEnabled` per chunk when the level is above
   `protocol`; `assertLineSafe` runs only on outbound client commands (one regex per command); sharing rights on the
   IMAP hot paths: no regression in the 100k numbers; the caps/budget accounting: not visible in the profiles (the
   per-address connection cap only mattered to the harness, DECISIONS P3).
