# stream: benchmark results

A/B of `main` (7d2bfc48) against `stream`, the same machine, the same session: Apple M4 Pro, 12 cores, macOS 27.2,
Node 24.22.1, shared with other agents (load average 5–22). `node bench/v4-run.ts --targets v4`
(bench/README.md) in two `git archive` trees, the order alternating per repetition; median of the runs (n main/stream).
One stream repetition of round 2 ran during a load spike (2k-1msg 669 msg/s); it is in the medians.

## SMTP inbound, default settings (bodies below `spool_after` = 25 MiB stay in memory)

| scenario | n | main msg/s | stream msg/s | ratio | main CPU ms/msg | stream CPU ms/msg | main p99 ms | stream p99 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2k-lockstep-c50 | 6/6 | 13,066 | 13,390 | 1.02 | 0.087 | 0.085 | 7.47 | 7.60 |
| 2k-pipelined-c50 | 6/6 | 17,023 | 16,690 | 0.98 | 0.069 | 0.070 | 5.87 | 6.09 |
| 2k-1msg-c50 | 6/6 | 4,904 | 5,066 | 1.03 | 0.212 | 0.206 | 3.72 | 3.57 |
| 100k-c50 | 3/3 | 8,614 | 8,811 | 1.02 | 0.162 | 0.157 | 11.33 | 11.19 |
| 5m-c10 | 3/3 | 465 | 471 | 1.01 | 4.004 | 3.978 | 33.17 | 32.42 |

Same throughput and CPU per message: the in-memory path changed only by a threshold check per chunk.

## SMTP inbound, spooled (`connection.ini spool_after = 1048576`, Email It In's value)

5m-c10, every 5 MB message spooled, sealed and read back once by the `queue_drain` plugin: 51–190 msg/s (median 165 in
round 1, 61/51/181 in round 2), 14–25 CPU ms per message, against 465 msg/s and 4.0 ms in memory. The spool is bound by
the disk: the server's main thread was 68 % idle in a CPU profile. Sealing costs 0.52 ms/MB, opening 0.58 ms/MB per
reader (`Spool` alone, including the file writes). v3 3.4.2 in memory: 45.65 msg/s, 26.1 ms (docs/p-perf/RESULTS.md).
Sealing frames without `Buffer.concat` raised a quick 5m spooled run from 154 to ~186 msg/s.

## Outbound drain (5000 × 4 KB, `bench/outbound/run.ts --only v4`)

| queue | n | main msg/s (min–max) | stream msg/s (min–max) | main CPU ms/msg | stream CPU ms/msg |
| --- | --- | --- | --- | --- | --- |
| fs (fsync) | 6/6 | 818 (807–926) | 776 (701–859) | 0.821 | 0.802 |
| fs-nofsync | 6/6 | 8930 (8317–9984) | 9606 (8933–9997) | 0.235 | 0.225 |

The drain runs no code this branch changed (queue store and outbound client only); the spread is the machine. With
fsync on, macOS serialises `F_FULLFSYNC` across the device (bench/README.md).

## Mailbox (SMTP → FS queue → deliver → store, `bench/mailbox/run.ts --queue-fsync false`, 1 account)

CPU per delivered message: main 0.965–1.253 ms, stream 0.960–1.046 ms (7 runs each). Delivered msg/s: main median 1,276
(469–1,368), stream 1,173 (1,116–1,396); SMTP intake competes with delivery in one process, so the rate follows the
intake (3,583–6,537 msg/s) and the machine.
