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

## Item 6 (`t-stream`): deliver streams over `max_in_memory`, the refusal check reads the stream, LMTP-in spools

A/B of `main` (9505c0a0) against `t-stream` (d05d613e…4a3fa041) in two `git archive` trees, the same machine (Apple
M4 Pro, macOS 27.2, Node 24.22.1), 4 repetitions per side alternating which goes first, `node bench/mailbox/run.ts
--queue-fsync false --duration 5` (SMTP → FS queue → deliver → store-sqlite + blob-pack, 1 account, 2 store
processes). CPU ms per delivered message counts the server and its store processes.

| scenario | main CPU ms/msg (min–max) | stream CPU ms/msg (min–max) | ratio | main del/s | stream del/s |
| --- | --- | --- | --- | --- | --- |
| 4 KB, queue path (memory + `appendRaw`) | 0.999 (0.970–1.155) | 1.015 (0.989–1.023) | 1.02 | 1,316 | 1,338 |
| 4 KB, `direct_local` | 0.448 (0.434–0.461) | 0.425 (0.415–0.430) | 0.95 | 2,284 | 2,472 |
| 3 MB, queue path (streamed: re-read for the blob write) | 67.5 (66.7–68.3) | 69.4 (69.3–69.6) | 1.03 | 27 | 25 |

Below the threshold (1 MiB) the path is the one main had: the same throughput and CPU within the machine's spread
(one main 4 KB run at 1.155 fell in a load spike and is in the median). Above it the message is re-read once from
the queue file and streamed to the store in 512 KiB frames: 3 % more CPU per 3 MB message for a delivery whose memory
no longer depends on the message size (the deliver test holds a 65 MiB delivery under 16 MiB of growth where the
buffered path held 62 MiB more). Two earlier forms were measured and dropped: indexing the streamed message eagerly
cost 60 % more CPU for 3 MB (the index is now built only where it is read: by Sieve, a `deliver_*` hook, or the
store's blob writer), and one `blob.chunk` RPC per 64 KiB read cost 20 % (the store client now batches writes into
frames of about 512 KiB).

Re-run on the final branch (`main` 9505c0a0 against `t-stream` dc0456bf, same commands,
4 repetitions per side, alternating, no errors): CPU ms/msg median (min–max) and delivered msg/s.

| scenario | main CPU ms/msg | t-stream CPU ms/msg | ratio | main del/s | t-stream del/s |
| --- | --- | --- | --- | --- | --- |
| 4 KB, queue path | 0.990 (0.958–1.052) | 1.007 (0.970–1.076) | 1.02 | 1,329 | 1,355 |
| 4 KB, `direct_local` | 0.423 (0.406–0.499) | 0.425 (0.419–0.488) | 1.00 | 2,485 | 2,475 |
| 3 MB, queue path | 73.0 (70.0–74.8) | 72.5 (69.3–77.4) | 0.99 | 25 | 23 |

Memory: the 65 MiB delivery in `deliver/test/stream.test.ts` measured 2.0 MiB of heap + external growth at the blob
commit when re-opened from its file, and none when copied through the spool first (the bound asserted is 16 MiB).

## `w-sievestream`: Sieve on the message's stream (ST10)

A/B of `main` (2379fb16) against `w-sievestream` in two trees with the same `node_modules`, the same machine (Apple M4
Pro, macOS 27.2, Node 24.22.1, shared with other agents: load average 15–37), 8 runs per side alternating which goes
first: `node bench/micro/sieve-deliver.bench.ts` (deliver through a Sieve script with header, address, body `:contains`
and editheader tests; memory store; `max_in_memory` 1 MiB). p50 per delivery, median of the runs, and the four
quietest pairs (runs 5–8).

| message | main p50 µs | branch p50 µs | ratio | runs 5–8 main | runs 5–8 branch |
| --- | --- | --- | --- | --- | --- |
| 4 KB (in memory) | 229 | 209 | 0.91 | 200, 184, 180, 149 | 206, 186, 189, 155 |
| 256 KB (in memory) | 4,007 | 3,789 | 0.95 | 3,512, 3,600, 3,426, 3,566 | 3,600, 3,474, 3,599, 3,373 |
| 900 KB (in memory) | 9,522 | 8,183 | 0.86 | 7,924, 8,055, 7,819, 7,660 | 8,019, 7,929, 8,165, 7,686 |
| 3 MB (streamed) | 30,137 | 24,536 | 0.81 | 23,239, 22,811, 23,252, 22,119 | 24,204, 24,391, 24,682, 23,505 |

Below `max_in_memory` the run reads the message whole as before: the same time within the machine's spread (the
quiet pairs differ by 0–4 %). Above it the run re-reads the message for the body test and the edited copy instead of
holding it: about 5 % more time for 3 MB in the quiet pairs, for a run whose memory no longer depends on the message
size. Memory: the 64 MB test in `sieve/test/delivery.test.ts` (header, body `:raw` and decoded base64 `:contains`,
size, editheader, include) measured no heap growth over its baseline; the buffered run held 60.5 MiB more.

