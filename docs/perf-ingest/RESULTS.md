# perf-ingest Benchmark Results

Environment: Apple M4 Pro (macOS, Node v24.22.1), shared multi-agent machine. Because concurrent background builds on
the host cause wall-clock jitter, both wall-clock throughput and **CPU ms/msg** (process-tree CPU per delivered message)
are reported, alongside the baseline runs from the same branch before changes.

## 1. End-to-End Mailbox Ingestion (`bench/mailbox/run.ts`)

Command shape: `--accounts 4 --conns 16 --size 4096 --duration 5 --nodes 0 --store-processes 1 --search none`.

| Mode | `fsync` | `direct_local` | SMTP msg/s | Delivered msg/s | CPU ms/msg | Drain ms | Errors |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Before (baseline) | `true` | `false` | 250.0 | 221.4 | 2.752 | 586.3 | 0 |
| After (run 1) | `true` | `false` | 218.8 | 174.7 | 2.568 | 1,123.3 | 0 |
| **After (run 1, Lever 4)** | `true` | **`true`** | **900.4** | **887.5** (**+301%**) | **0.813** (**−70%**) | **2.6** | 0 |
| After (run 2, host busy) | `true` | `false` | 193.6 | 138.1 | 2.646 | 1,948.1 | 0 |
| **After (run 2, Lever 4)** | `true` | **`true`** | **504.7** | **494.2** (**+258%** vs paired queued) | **1.055** (**−60%**) | **1.8** | 0 |
| Before (baseline) | `false` | `false` | 5,881.5 | 3,377.3 | 0.916 | 3,634.5 | 0 |
| After (run 1) | `false` | `false` | 5,015.8 | 2,685.5 | 1.156 | 4,271.3 | 0 |
| **After (run 1, Lever 4)** | `false` | **`true`** | **3,076.7** | **3,032.4** | **0.622** (**−32%** vs baseline, **−46%** vs paired queued) | **2.2** | 0 |
| After (run 2, host busy) | `false` | `false` | 1,587.9 | 860.4 | 1.541 | 4,153.2 | 0 |
| **After (run 2, Lever 4)** | `false` | **`true`** | **2,020.4** | **1,991.0** (**+131%** vs paired queued) | **0.697** (**−55%** vs paired queued) | **2.1** | 0 |

Key takeaways:
- **Durable (`fsync=true`)**: `direct_local = true` delivers **3.6×–4.0× higher end-to-end throughput** (221 → 888 msg/s
  unloaded; 138 → 494 msg/s under host contention), cuts CPU per delivered message by **60–70%** (2.75 → 0.81 ms/msg),
  and drops queue drain latency from **586–1,948 ms to ~2 ms**.
- **CPU-isolated (`fsync=false`)**: `direct_local = true` cuts CPU per delivered message by **32–55%** (0.916 → 0.622
  ms/msg) and eliminates the 3.6–4.3 s queue drain cliff (~2 ms drain).

## 2. Outbound Delivery (`bench/outbound/run.ts --only v4`)

2,000 × 4 KiB messages, 10 connections (reusable connection deadline timer + pool-first reuse skipping redundant DNS).

| Run | Throughput (msg/s) | CPU ms/msg | Delta CPU |
| --- | ---: | ---: | ---: |
| Before (baseline) | 873 | 0.838 | — |
| After (run 1) | **1,130** (**+29%**) | **0.600** | **−28.4%** |
| After (run 2, host busy) | 825 | **0.567** | **−32.3%** |

## 3. `@haraka/smtp` Engine (`bench/smtp/budget.ts`)

| Benchmark | Before | After (quiet) | Budget |
| --- | ---: | ---: | --- |
| `NOOP (push + reply)` | 0.77 µs | **0.66 µs** (−14%) | — |
| `MAIL with params + RSET` | 2.37 µs | **2.12 µs** (−11%) | — |
| `2 KB on a reused session` | 5.41 µs | 5.41 µs | 100 µs ok |
| `DATA: 1 MB in 64 KiB reads` | 241.6 µs | 242.1 µs | 1,000 µs ok |
| `DATA: 1 MB in 1 KiB reads` | 404.6 µs | **391.9 µs** | 1,000 µs ok |

Coverage on `packages/protocols/smtp/src/**`: **100.00%** lines, branches, and functions.
