# Filesystem queue store (`@haraka/queue`)

`createFsQueueStore(options)` implements `QueueStore` (packages/storage/queue/src/store.ts) over one directory. It reads a
Haraka v3 queue directory in place (01 §10 C4), and several worker processes can share one directory.

## What is built

| File | What |
| ---- | ---- |
| `packages/storage/queue/src/fs-store.ts` | `FsQueueStore`, `createFsQueueStore`, `FsQueueStoreOptions` |
| `packages/storage/queue/src/qfile.ts` | file names (native, v3, temp), header codec, v3 todo → `QueueItem` mapping |
| `conformance/server/queue/kit.ts` | `queueStoreConformance(name, harness)`: node:test cases for every contract point |
| `conformance/server/queue/host.ts`, `processes.ts` | a store in a child process, driven over IPC (cross-process and crash tests) |
| `conformance/server/queue/crash-kit.ts` | `runQueueCrashLoop`: kill -9 under load, `QueueLedger` checks each acknowledged item |
| `packages/storage/queue/test/` | the kit and crash loop run against the FS store, v3 in-place tests, FS-specific tests |
| `packages/storage/queue/test/fixtures/make-v3-queue.ts` | writes v3 queue files with v3's own `outbound/qfile.js` and `build_todo` |
| `packages/storage/queue/test/fixtures/v3-queue/` | 4 generated v3 files + one real v3 file from Haraka's `test/queue` (MIT) |
| `packages/storage/queue/test/bench-enqueue.ts` | enqueue throughput |

Options: `dir`, `host` (temp file names; default `os.hostname()`), `clock` (core `Clock`), `log` (core `Logger`),
`fsync` (default true), `onAttemptEnd(item, end)`, `commitMs` (default 5 min), `watch` (default true), `rescanMs`
(default 30 s), `tmpMaxAgeMs` (default 1 h). `store.opened` resolves when the directory is indexed; every method waits
for it, so `createFsQueueStore` is synchronous and fits `queueStoresExtensionPoint`.

Log lines about one item carry `queue_id` and `trace_id`; other lines carry the scope of the logger passed in
(`worker:3`). Without a logger the store logs nowhere.

## On-disk format

Content (both formats): 4-byte big-endian header length, a JSON header, then the raw message (v3
`outbound/index.js` `build_todo`).

**Native files.** Header: `{ "v": 1, ...QueueItem }` without `nextAttemptAt`/`attempts`; addresses as
`{ address, user, host, original }`. The size is the file size minus the header. The state lives in the name:

```
q4_<fmt>_<id>_<rev>_<state>_<nextAttemptAt>_<attempts>_<expires>_<token>
```

- `fmt` 4, or 3 for a v3 file that was leased or released but whose content was not rewritten yet.
- `rev`: content revision, bumped on every rewrite.
- `state`: `R` ready/deferred, `L` leased, `C` committing (a holder rewriting the file), `Q` quarantined.
- `attempts`: attempts finished; a lease is attempt `attempts + 1`. `expires`/`token`: the lease or commit deadline.

v3 ignores these files (`qfile.parts` accepts only 4 or 7 `_`-fields). Temp files are
`__tmp__.q4t_<pid>_<host>_<nonce>_<n>` (v3's `__tmp__.` prefix). `.suspended.json` holds suspensions. Unreadable files
are renamed `error.<name>` as v3 does.

**v3 files** (`<queueTime>_<nextAttempt>_<attempts>_<pid>_<uniq>_<counter>_<host>`, and the pre-2017 4-field form) are
indexed as `remote` items: id `v3.<queueTime>.<pid>.<uniq>.<counter>`, `traceId` = `todo.uuid`, domain =
`todo.domain` lower-cased, transport `smtp`, relay null, `rcpt_to`/`mail_from` as addresses, `notes`, `queue_time`,
attempts and next attempt from the name, `force_tls` → a TLS policy with `fallbackToCleartext: false`. All recipients
are `pending` (or `deferred` when attempts > 0): v3 kept no per-recipient state. `body()` streams the bytes after the
todo.

## Decisions

1. **State in the file name; a rename of the exact name read is the claim.** Of several processes renaming the same
   name, one succeeds and the others get ENOENT, so lease, release, expiry takeover and admin changes need no lock
   file. Each name exists once (rev, expiry and token change), so no ABA. Alternative: O_EXCL lock files with expiry,
   which need a second, racy step to break an expired lock. To change: `#rename`/`#claimed` in fs-store.ts.
2. **Content changes: claim, then a new revision.** `complete`/`defer`/`quarantine` rename `L`/`R` → `C` (claim), write
   rev+1 to a temp file (header + body copied), fsync, rename it into place, unlink `C`, fsync the directory, then fire
   events. A crash between the final rename and the unlink leaves two names for one id; the higher rev wins and the
   scan removes the other. A `C` alone means the attempt was lost: after `commitMs` it ends as one `deferred`. On an
   I/O error after the claim the store renames `C` back to the lease, so the caller still holds it. Alternative: a body
   file plus a small metadata file per item (no body copy on defer). To change: `#rewrite`.
3. **One file per destination, each with the whole body** (v3 parity; a 2 KB message costs nothing extra). Enqueue
   writes all files of a request, fsyncs them, renames them, then fsyncs the directory once (group commit across
   concurrent enqueues). A crash between the renames of a multi-destination request can leave some of them queued
   with no 250 sent (v3 has the same window).
4. **Lease, release and expiry renames are not fsynced.** If a power loss undoes one, the item is leased again or its
   lease expires again; the process that held the counters is gone too. Note: Node's fsync on macOS is `fsync(2)`,
   not `F_FULLFSYNC`.
5. **Ids** are `<txn_id>.<k>` (QueueId's documented form) when the transaction id is file-name safe and unused in this
   process, else `<UUID>.<k>`.
6. **Terminal events (decisions-needed #18).** An attempt covers the recipients that were `pending`/`deferred` when
   leased. `complete`/`defer` give each of them one outcome: `delivered`, `bounced`, `deferred`; an omitted recipient
   counts as `deferred`; outcomes for recipients the attempt did not cover are ignored with a warning. When every
   covered recipient comes back `pending`, nothing was tried: one `delayed` event, attempts unchanged (v3 DELAY). One
   event per outcome group. A `delivered` event's `report` holds what the store knows (recipients, first reply,
   delay); host/ip/TLS are the transport's. `complete` with recipients left keeps the item ready now.
7. **Lost attempts** end as one `deferred` with `delayMs: 0`, fired by the instance whose rename ends them: lease
   expiry (also found after a restart), an abandoned commit, `remove`/`quarantine` of a leased item. The item's
   attempts count the lost attempt; recipient attempts do not (their content is unchanged). Events fire after the
   change is durable; a crash between the two loses that attempt's events with the process that held the counters.
8. **`release`** returns the item unchanged: no attempt, no event.
9. **Suspensions** are shared through `.suspended.json` (written atomically). `until: null` suspends until resumed; a
   time not in the future resumes. Concurrent `suspend` calls from different processes: the last writer wins.
10. **Cross-process visibility.** `fs.watch` on the directory; events this instance did not cause are refreshed per
    file in 5 ms batches (a batch over 64 files triggers a full scan), and a full rescan every `rescanMs` heals missed
    events. Correctness never depends on the index: a stale name fails its rename and triggers a rescan.
11. **Temp files** are removed at open when written on this host by a dead pid, or older than `tmpMaxAgeMs`.
12. **Admin.** `retryNow` makes deferred items ready (quarantined ones only with `state: 'quarantined'`, which lifts
    the quarantine); `remove`/`quarantine` wait up to 2 s for another holder's commit. `list` filters `from`/`rcpt` by
    case-insensitive substring and `olderThan` by `queuedAt`; the cursor is opaque.
13. **v3 items** keep their name until first claimed; the first content change writes them natively (fmt 4). Writing
    v3 format (`v3Interop`, for a downgrade) is not built.
14. `notes.queue.next_hop` of v3 items is not interpreted: routing (the `route` hook / legacy `get_mx`) decides.

## Gaps

- `v3Interop` (write v3 files) is not built.
- No `QUEUE_FULL` limit.
- `lease`, `ready` and the timer scan every index entry: O(items) per call. Fine for tens of thousands of items;
  per-destination ready heaps would be the next step.
- Full rescans read the whole directory; a very large queue with many foreign changes per second pays a readdir each.
- The I/O-failure test uses file permissions and is skipped when run as root.
- `#watchFailed` (fs.watch unavailable, e.g. Linux inotify limit) is not exercised by a test.

## WP0 interface changes

None to item.ts, store.ts, outbound.ts, tls-policy.ts. `packages/storage/queue/src/index.ts` gains a runtime export (additive).
Suggested row for docs/wp0/changes.md (outside this branch's ownership):

| 2026-11-29 | queue | Added runtime exports `createFsQueueStore`, `FsQueueStore`, `FsQueueStoreOptions` (with the `onAttemptEnd` option) | FS queue store implementation | haraka, deliver |

## Numbers

Apple M4 Pro, macOS 27.2.1, APFS, Node 24.22.1, shared machine (load average 35–45 during the runs).

**Crash loop** (kill -9 at a random 30–250 ms under an enqueue loop and a lease/complete-or-defer loop; after each
kill every acknowledged item is present exactly once with its body, completed ones are gone, no temp or unreadable
file is left): 150 iterations, 0 failures, 1411 enqueues, 1119 completes, 458 defers acknowledged, mean kill at 143 ms.

**Enqueue throughput**, 1 recipient, 2 KB message, 2000 messages:

| concurrency | fsync on | fsync off |
| ----------- | -------- | --------- |
| 1 | 36 msg/s | 300 msg/s |
| 8 | 136 msg/s | 1264 msg/s |
| 32 | 214 msg/s | 869 msg/s |

With fsync each enqueue costs two fsyncs (file, directory); concurrent enqueues share directory fsyncs. A CPU profile
of the fsync-off run is 95% idle: the time is file-system latency on the loaded machine, not CPU.

## Re-run

```sh
node --test packages/storage/queue/test/                                    # kit, crash (5 kills), v3, FS tests
QUEUE_CRASH_ITERATIONS=150 node --test packages/storage/queue/test/crash.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/storage/queue/src/**' \
  --test-coverage-include='conformance/server/queue/**' packages/storage/queue/test/*.test.ts
node packages/storage/queue/test/bench-enqueue.ts 2000 1 8 32
node packages/storage/queue/test/fixtures/make-v3-queue.ts [<haraka-v3-checkout>]   # regenerate the v3 fixture
```

Coverage at the last commit: packages/storage/queue/src 98.9% lines, 96.8% branches, 97.4% functions; conformance/server/queue
99.8% / 97.8% / 98.2%.

## Sources

Haraka v3.4.2 `outbound/qfile.js`, `todo.js`, `queue.js`, `hmail.js`, `index.js` and `test/queue/` (MIT); the WP0
contract; POSIX rename(2)/fsync(2) semantics. No other server's source was read.

## Changes after the first merge (2026-11-29)

- Speed: a per-destination index (a lease looks only at its own destination), sweeps only past the earliest known
  lease deadline, own renames and creations skip the watch refresh, a delivered item is removed with one unlink of its
  leased name (no claim rename), and the renames of one lease call run in parallel. `exclusive: true` (the server
  sets it for `nodes=0`, with `watch: false`) keeps leases in memory: a delivery costs one unlink and a grouped
  directory fsync. Outbound bench (`node bench/outbound/run.ts --only v4 --messages 2000`, 4 KB, 10 connections): from
  204 msg/s to 600–870 msg/s on a machine at load 20–35 (v3.4.2: 754 msg/s in s-outbound's run); the store alone
  (`.work`-style micro run, 10 workers) drains ~800 msg/s, bounded by APFS rename/unlink/fsync latency (4–10 ms each
  under load).
- `holdUntil` (EnqueueRequest, QueueItem): not leased before it, `remove()` cancels, kept in the file header.
