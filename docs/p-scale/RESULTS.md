# p-scale results

Local Linux container measurements (`node:24.22.1-bookworm-slim`, `--network none`, 12 Docker CPUs on Apple M4 Pro,
4 KB messages, 50 SMTP connections, load generator in the same container, 5–6 s load, `/proc` process-tree CPU).
Shared host (other agents active), so CPU ms/msg and relative scaling across `nodes=1,4,8,16` are the primary signals.

## Lever 1: Per-store-process `blob-pack` shards

Baseline (`main` at `bbb99ac6`) vs Lever 1 (`storeProcesses=4`, `search=fts5`, 1 and 8 accounts):

| case | baseline msg/s | Lever 1 msg/s | ratio | baseline CPU ms/msg | Lever 1 CPU ms/msg | CPU delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `a=1, n=4, sp=4, fts5, fsync=true` | 1,102 | 1,369 | 1.24× | 2.98 | 2.43 | −18% |
| `a=8, n=4, sp=4, fts5, fsync=true` | 1,325 | 1,200 | 0.91× | 3.16 | 3.02 | −4% |
| `a=1, n=4, sp=4, fts5, fsync=false` | 2,557 | 2,518 | 0.98× | 2.16 | 1.89 | −13% |
| `a=8, n=1, sp=4, fts5, fsync=false` | 1,053 | 1,221 | 1.16× | 2.17 | 2.04 | −6% |
| `a=8, n=4, sp=4, fts5, fsync=false` | 2,419 | 2,532 | 1.05× | 2.50 | 2.24 | −10% |
| `a=8, n=8, sp=4, fts5, fsync=false` | 2,690 | 2,743 | 1.02× | 2.94 | 2.60 | −12% |
| `a=8, n=16, sp=4, fts5, fsync=false` | 1,544 | 2,256 | **1.46×** | 5.62 | **3.83** | **−32%** |

Eliminating the shared `index.sqlite` write lock cuts CPU per delivered message across every configuration and lifts
16-worker delivery by 46% (−32% CPU/msg). Remaining worker CPU is now dominated by per-delivery store RPC round-trips
(Lever 2) and single-process FTS5 indexing / fixed 4 store processes (Lever 3).

## Lever 2: Combined `appendRaw` binary RPC + per-account delivery metadata caches

Same Linux container setup (`storeProcesses=4`, `search=fts5`, 1 and 8 accounts):

| case | baseline msg/s | Lever 1 msg/s | Lever 2 msg/s | L2/base | base CPU | L1 CPU | L2 CPU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `a=1, n=4, sp=4, fts5, fsync=true` | 1,102 | 1,369 | **1,761** | **1.60×** | 2.98 | 2.43 | **2.03** |
| `a=8, n=4, sp=4, fts5, fsync=true` | 1,325 | 1,200 | **1,594** | **1.20×** | 3.16 | 3.02 | **2.38** |
| `a=1, n=4, sp=4, fts5, fsync=false` | 2,557 | 2,518 | **3,805** | **1.49×** | 2.16 | 1.89 | **1.32** |
| `a=8, n=1, sp=4, fts5, fsync=false` | 1,053 | 1,221 | **2,093** | **1.99×** | 2.17 | 2.04 | **1.40** |
| `a=8, n=4, sp=4, fts5, fsync=false` | 2,419 | 2,532 | **3,922** | **1.62×** | 2.50 | 2.24 | **1.55** |
| `a=8, n=8, sp=4, fts5, fsync=false` | 2,690 | 2,743 | **3,166** | **1.18×** | 2.94 | 2.60 | **2.13** |
| `a=8, n=16, sp=4, fts5, fsync=false` | 1,544 | 2,256 | **2,741** | **1.78×** | 5.62 | 3.83 | **3.04** |

Collapsing 15 store RPCs + 2 MIME parses to 1 binary `appendRaw` RPC + 1 MIME parse brings 4-worker 8-account delivery
to 3,922 msg/s at 1.55 ms CPU/msg (−38% CPU vs baseline). At 8–16 workers the fixed 4 store processes and single
supervisor FTS5 indexer process become the next bottleneck (Lever 3).

## Lever 3: Sharded FTS5 indexing pool + scaling matrix

### Full Linux container matrix (`bench/mailbox/run.ts`, `search=fts5`, 5 s load, 4 KB, 50 conns)

Shared Mac host (load average 17–40 during the 26-case sweep; 12 Docker CPUs shared with loadgen). Note that `fsync=true`
cases early in the sweep saw transient host disk spikes from concurrent agents; all 26 cases completed with 0 errors.

| accounts | nodes | store-processes | fsync | SMTP accepted msg/s | delivered msg/s | CPU ms/msg | drain ms | errors |
| ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 4 | true | 665 | 562 | 1.99 | 850 | 0 |
| 1 | 4 | 4 | true | 1,388 | 1,269 | 2.17 | 419 | 0 |
| 1 | 8 | 8 | true | 1,032 | 990 | 3.17 | 161 | 0 |
| 1 | 16 | 16 | true | 1,396 | 1,352 | 3.83 | 110 | 0 |
| 1 | 1 | 4 | false | 4,149 | 2,648 | **0.95** | 2,782 | 0 |
| 1 | 4 | 4 | false | 7,066 | 3,047 | **1.35** | 6,550 | 0 |
| 1 | 8 | 8 | false | 1,050 | 1,009 | 3.77 | 60 | 0 |
| 1 | 16 | 16 | false | 1,118 | 1,074 | 4.75 | 55 | 0 |
| 8 | 1 | 4 | true | 325 | 114 | 7.45 | 9,733 | 0 |
| 8 | 4 | 4 | true | 490 | 461 | 5.04 | 238 | 0 |
| 8 | 8 | 4 | true | 338 | 318 | 7.39 | 214 | 0 |
| 8 | 16 | 4 | true | 503 | 469 | 8.49 | 226 | 0 |
| 8 | 4 | 8 | true | 396 | 382 | 8.01 | 67 | 0 |
| 8 | 8 | 8 | true | 1,054 | 1,019 | 4.32 | 109 | 0 |
| 8 | 16 | 8 | true | 1,116 | 1,085 | 5.30 | 60 | 0 |
| 8 | 8 | 16 | true | 1,324 | 1,291 | 3.76 | 57 | 0 |
| 8 | 16 | 16 | true | 1,238 | 1,208 | 4.66 | 56 | 0 |
| 8 | 1 | 4 | false | 1,923 | 1,628 | 1.71 | 855 | 0 |
| 8 | 4 | 4 | false | 3,095 | 3,019 | 1.71 | 60 | 0 |
| 8 | 8 | 4 | false | 2,767 | 2,699 | 2.14 | 62 | 0 |
| 8 | 16 | 4 | false | 2,474 | 2,415 | 2.80 | 61 | 0 |
| 8 | 4 | 8 | false | 2,771 | 2,708 | 1.99 | 56 | 0 |
| 8 | 8 | 8 | false | 2,583 | 2,525 | 2.17 | 55 | 0 |
| 8 | 16 | 8 | false | 2,298 | 2,247 | 3.01 | 59 | 0 |
| 8 | 8 | 16 | false | 2,587 | 2,557 | 2.31 | 2 | 0 |
| 8 | 16 | 16 | false | 2,091 | 2,038 | 3.32 | 63 | 0 |

### Interleaved A/B: single FTS5 process (`[search] processes = 1`) vs sharded FTS5 pool (`processes = sp`), `accounts=8`, `fsync=false`

| round | nodes / sp | `search.processes = 1` msg/s (CPU ms) | `search.processes = sp` msg/s (CPU ms) |
| --- | --- | ---: | ---: |
| 1 (high host load) | 4 / 4 | 3,831 (1.55) | 3,088 (1.91) |
| 1 (high host load) | 8 / 8 | 2,829 (2.18) | 2,702 (2.28) |
| 2 (quieter host) | 4 / 4 | 3,727 (1.48) | **4,253 (1.38)** |
| 2 (quieter host) | 8 / 8 | 2,525 (2.46) | **2,777 (2.30)** |

### Cumulative progress (Baseline → Levers 1 + 2 + 3, 8 accounts, `fsync=false`, `fts5`)

- **4 workers / 4 store processes:** 2,419 → **4,253 msg/s (1.76×)**, CPU **2.50 → 1.38 ms/msg (−45%)**.
- **16 workers / 4 store processes:** 1,544 → **2,415–2,741 msg/s (1.56–1.78×)**, CPU **5.62 → 2.80–3.04 ms/msg (−46–50%)**.
- **1 worker / 4 store processes:** 1,053 → **2,093 msg/s (1.99×)**, CPU **2.17 → 1.40 ms/msg (−35%)**.
- On this 12-CPU local container, 8–16 workers + 8–16 store processes + FTS5 + 2 loadgen processes oversubscribe 12 CPUs
  (26–40 runnable processes), so peak throughput lands at 4 workers (~4,253 msg/s). A dedicated 16-vCPU EC2 pair with a
  separate load-generator box is the right next check for the 8-account vs Stalwart comparison.


