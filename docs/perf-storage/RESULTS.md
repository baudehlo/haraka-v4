# perf-storage Benchmark Results

Environment: Apple M4 Pro (macOS, Node v24.22.1), shared build host.

## Before vs After

### `conformance/store/sqlite-bench.ts` (`--group-commit-ms 2 --fullfsync`)

| Metric | Before | After | Change |
| --- | ---: | ---: | ---: |
| `ipc.inProcessUs` (`status()` read) | 63.62 µs (484.6 µs in profile) | **9.14 µs** | **7.0× faster** |
| `ipc.storeProcessUs` (`status()` read) | 139.53 µs | **49.47 µs** | **2.8× faster** |
| `ipc.pipelinedUs` | 13.95 µs | **12.12 µs** | **1.15× faster** |

Default `sqlite-bench` (`--group-commit-ms 0`): `ipc.inProcessUs` dropped from **22.31 µs → 8.52 µs** (**2.6× faster**).

### Subsystem Micro-Benchmarks (same host, wall time + after CPU time)

| Subsystem / Operation | Before (wall) | After (wall) | After (CPU) | Speedup |
| --- | ---: | ---: | ---: | ---: |
| `@haraka/message-index` `preview()` 5,000 × 80 KB body | 2,199.03 ms | **21.45 ms** | 23.11 ms | **102.5×** |
| `@haraka/message-index` `casemap()` 50,000 ASCII strings | 75.59 ms | **1.86 ms** | 2.46 ms | **40.6×** |
| `@haraka/message-index` `indexBuilder` 500 × 80 KB msgs | 449.86 ms | **246.78 ms** | 269.46 ms | **1.82×** |
| `@haraka/store-sqlite` `status()` 500× (`fsync=true`) | 16.17 ms (32.3 µs) | **3.86 ms (7.7 µs)** | 3.91 ms | **4.19×** |
| `@haraka/store-sqlite` `status()` 1,000× (`fsync=false`) | 87.11 ms | **64.39 ms** | 65.58 ms | **1.35×** |
| `@haraka/store-sqlite` `fetchMeta` 10 × 1,000 (ENVELOPE+BODYSTRUCTURE+FLAGS) | 107.47 ms | **88.23 ms** | 100.06 ms | **1.22×** |
| `@haraka/store-sqlite` `search` 200× subject prefilter | 59.80 ms | **55.43 ms** | 56.43 ms | **1.08×** |
| `@haraka/search-fts5` `candidates(box)` 2,000× | 147.31 ms | **138.40 ms** | 142.82 ms | **1.06×** |
| `@haraka/search-fts5` `candidates(all)` 2,000× | 166.62 ms | **159.39 ms** | 162.90 ms | **1.05×** |
| `@haraka/imap` `Writer` encode 10 × 1,000 FETCH responses | 49.37 ms | **20.00 ms** | 44.16 ms | **2.47×** |
| `@haraka/jmap` `Mailbox/get` 200× (3 mailboxes, 2,000 msgs) | 93.63 ms | **9.86 ms** | 12.46 ms | **9.50×** |
| `@haraka/jmap` `Mailbox/get` 200× (without `shareWith`) | 70.32 ms | **6.53 ms** | 8.86 ms | **10.77×** |
| `@haraka/jmap` `Email/query` 200× (inMailbox + keyword + size + date) | 85.57 ms | **23.35 ms** | 35.87 ms | **3.66×** |
| `@haraka/blob-pack` `get()` 2,000 × 4 KB blobs | 143.34 ms (13,953/s) | **40.94 ms (48,852/s)** | 49.13 ms | **3.50×** |

## Verification

- All 6 optimizations implemented across the 7 owned packages.
- 100% coverage list (`store`, `store-sqlite` core files, `message-index`, `imap/encoder`) verified at 100.00% lines/branches/functions.
- Full `npm run ci` (licences, lint, format, typecheck, full workspace test + coverage gate, build) run prior to `MERGE READY`.
