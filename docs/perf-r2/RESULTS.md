# perf-r2 Benchmark Results

Environment: Apple M4 Pro (macOS, Node v24.22.1), shared multi-agent host. All before/after comparisons below were
measured in paired back-to-back runs against `main` (`8eaabc8e`, post-`perf-storage` and `perf-ingest`) vs `perf-r2`
under the same host load, reporting both wall time and process CPU time.

## 1. End-to-End Mailbox Ingestion (`bench/mailbox/run.ts`)

Command shape: `--accounts 4 --conns 16 --size 4096 --duration 5 --procs 1 --store-processes 1 --search fts5 --direct-local`.

| Config | Before msg/s | After msg/s | Before CPU ms/msg | After CPU ms/msg | CPU Delta |
| --- | ---: | ---: | ---: | ---: | ---: |
| `nodes=0`, `fsync=false` | 2,812.9 | 2,210.3 | 0.743 | **0.694** | **−6.7%** |
| `nodes=0`, `fsync=true` | 1,166.2 | **1,483.8** (+27%) | 0.876 | **0.844** | **−3.6%** |
| `nodes=2`, `fsync=false` | 2,841.9 | **4,323.7** (+52%) | 0.934 | **0.738** | **−21.0%** |
| `nodes=2`, `fsync=true` | 1,407.0 | 1,399.3 | 1.009 | **1.000** | **−1.0%** |

All runs had 0 errors and ~1.5–3.2 ms drain time.

## 2. Outbound Delivery (`bench/outbound/run.ts --only v4`)

4 KiB messages, 10 connections (measures queue drain to SMTP sink).

| Queue mode | Messages | Before msg/s | After msg/s | Before CPU ms/msg | After CPU ms/msg | CPU Delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `--queue fs` (fsync on) | 1,500 | 911 | 850 | 0.649 | **0.628** | **−3.2%** |
| `--queue fs-nofsync` | 2,000 | 7,102 | **8,287** (+16.7%) | 0.275 | **0.241** | **−12.4%** |

## 3. Store-Process RPC (`conformance/store/sqlite-bench.ts --group-commit-ms 2 --fullfsync`)

| Metric | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `ipc.inProcessUs` | 8.36 µs | **7.73 µs** | 1.08× |
| `ipc.storeProcessUs` | 124.55 µs | **88.50 µs** | **1.41×** |
| `ipc.costUs` (IPC overhead) | 116.19 µs | **80.77 µs** | **1.44×** |
| `append` (`store-process`, 1 acct, c=32) | 578 msg/s | **2,250.5 msg/s** | **3.89×** |
| `append` (`store-process`, 4 accts, c=32) | 460 msg/s | **1,509.5 msg/s** | **3.28×** |

Note: `sqlite-bench` throughput numbers are sensitive to host contention; IPC framing micro-benchmarks below isolate the
exact CPU savings cleanly.

## 4. IMAP Server (`conformance/imap/perf.ts`, 10,000 msgs, SQLite + FTS5)

All 9 M4 budgets pass. End-to-end 10k `fetch-flags` stays within 21.6–21.8 ms (dominated by SQLite row decoding outside
`perf-r2` ownership); `search-subject` CPU dropped from **2.66 → 2.14 ms** (**−19.5%**) and `search-unseen` CPU from
**5.80 → 5.27 ms** (**−9.1%**). The isolated `fetchMetaResponse` + `parse` micro-benchmarks below show the direct win
on the owned IMAP code paths.

## 5. Paired Subsystem Micro-Benchmarks

| Subsystem / Operation | Before (wall) | After (wall) | Wall Speedup | Before (CPU) | After (CPU) | CPU Speedup |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `@haraka/haraka` `MessageBody.bytes` (5 KB, `dotStuffed`) | 266.10 ms | **89.73 ms** | **2.97×** | 268.02 ms | **96.13 ms** | **2.79×** |
| `@haraka/haraka` `MessageBody.bytes` (5 KB, `edited:false`) | 57.30 ms | **34.14 ms** | **1.68×** | 75.11 ms | **44.88 ms** | **1.67×** |
| `@haraka/haraka` `Headers.parse` + `get`/`first`/`render` | 50.02 ms | **30.67 ms** | **1.63×** | 60.43 ms | **47.07 ms** | **1.28×** |
| `@haraka/queue` `FsQueueStore.body` (4 KB × 200) | 17.52 ms | **7.76 ms** | **2.26×** | 31.56 ms | **9.93 ms** | **3.18×** |
| `@haraka/queue` `qfile.formatNative` (100k×) | 13.64 ms | **6.32 ms** | **2.16×** | 18.46 ms | **10.90 ms** | **1.69×** |
| `@haraka/queue` `qfile.encodeNative` + `encodeHeader` (40k×) | 79.64 ms | **60.18 ms** | **1.32×** | 85.28 ms | **70.39 ms** | **1.21×** |
| `@haraka/imap` `fetchResponse` (10k msgs, FLAGS+MODSEQ) | 21.33 ms | **8.00 ms** | **2.67×** | 23.78 ms | **11.33 ms** | **2.10×** |
| `@haraka/imap` `parser.parse` (5 commands × 15k) | 162.54 ms | **125.52 ms** | **1.29×** | 233.47 ms | **206.55 ms** | **1.13×** |
| `@haraka/store-sqlite` `FrameReader.push` (16 frames/chunk) | 29.90 ms | **18.91 ms** | **1.58×** | 32.09 ms | **24.35 ms** | **1.32×** |
| `@haraka/store-sqlite` `encodeFrame` (4 KB bin, A/B) | 26.30 ms | **15.83 ms** | **1.66×** | — | — | — |
| `@haraka/store-sqlite` `LineReader.push` (100 lines/chunk) | 10.39 ms | **9.33 ms** | **1.11×** | 11.10 ms | **10.15 ms** | **1.09×** |
| `@haraka/groupware` `serializeICalendar` (10k×) | 133.46 ms | **101.98 ms** | **1.31×** | 177.73 ms | **101.75 ms** | **1.75×** |
| `@haraka/groupware` `serializeVCard` (10k×) | 77.94 ms | **45.26 ms** | **1.72×** | 109.80 ms | **77.14 ms** | **1.42×** |
| `@haraka/groupware` `parseVCard` (10k×) | 95.57 ms | **84.83 ms** | **1.13×** | 169.20 ms | **115.44 ms** | **1.47×** |
