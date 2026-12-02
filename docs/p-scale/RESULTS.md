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
