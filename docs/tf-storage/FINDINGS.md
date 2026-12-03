# Timing and clock dependence in storage tests (tf-storage, 2026-12-03)

Area: `packages/storage/**` except `groupware`, `conformance/{store,search,blob,model}`, `conformance/server/queue/{kit,crash-kit}.ts`,
`conformance/crash/loop.ts`. Classes: 1 timing as synchronisation, 2 timing as assertion, 3 dates depending on now, 4 other
environment dependence (plus unbounded waits).

## Fixed

| File | Class | Cause | Fix |
|---|---|---|---|
| `conformance/blob/crash-kit.ts:23` | 2 | The kill landed a fixed time after the children were ready; `blob-pack/test/crash.test.ts` asserted more than 10 acked blobs per iteration, and the planted-bug test needed every bug kind within 1.5 s. | `killWhen(progress)` arms the kill timer on reported acks/deletes/torn reads (default one ack), bounded at 120 s. The planted-bug test arms on 100 acks, 5 deletes and a torn read. |
| `conformance/store/crash-kit.ts:302`, `conformance/store/groupware-crash.ts:254`, `conformance/server/queue/crash-kit.ts:98` | 2 | Timed kill under load could land before any write; tests asserted `append >= ITERATIONS` (blob-pack store-crash) or only "some write". | `start` makes one acknowledged APPEND / PUT / enqueue before the kill timer; the store-sqlite, store-postgres, blob-pack and queue crash tests assert one per iteration. |
| `packages/storage/blob-fs/test/crash.test.ts:31` | 2 | Kill 50-400 ms after ready; `acknowledged.size > 0` over 5 kills. | Kill after the first acknowledged blob (bounded), plus 0-350 ms. |
| `conformance/store/blob-kit.ts:176` | 2 | Sweep test slept 1.6 s + resolution with a 1.5 s grace: a stall of 1.5 s between the re-commit and the sweep swept the young blobs. | Each sweep's grace is `Date.now() - cutoff`, so its cutoff falls between the two batches of writes regardless of how long they took; the margin covers the age resolution and a lagging file-system clock. |
| `conformance/model/sessions.ts:439` | 1 | IDLE waited 200 ms for the first push and failed "IDLE did not push EXISTS" when a loaded server pushed later. | Wait for the EXISTS line itself, bounded by `idlePushMs` (now 15 s, failure bound only). IDLE continuation/completion bounds 5 s → 15 s. |
| `conformance/server/queue/kit.ts:269`, `conformance/server/queue/kit.ts:507` | 1 | Polls with 3 s / 2 s bounds, then assert. | `waitFor` (15 s failure bound). |
| `packages/storage/queue/test/fs-store.test.ts` (12 polls, local `until`) | 1 | `for (i < N) sleep(20)` polls with 1-10 s bounds (1 s for the rescan catch-up), then assert. | `waitFor` with a message per wait. |
| `packages/storage/blob-pack/test/pack.test.ts:33` (4 uses), `packages/storage/store-sqlite/test/pack-shards.test.ts:150` | 1 | `setTimeout(5/15)` before a `graceMs: 0` sweep, which takes blobs touched strictly before its `Date.now()`. libuv measures timers from the cached loop time, so the timer can fire with less real time elapsed. | Wait until `Date.now()` passes the last write. |
| `packages/storage/search-fts5/test/fts5.test.ts:179` | 1 | Slept 20 ms twice and hoped the host had replied (the EPIPE branch ran or not). | The host reads `port.connected` when it replies: a getter resolves the wait; the test asserts the EPIPE `send` ran. |
| `packages/storage/store/test/search.test.ts` | 1 | Local `until`: 1000 × 1 ms (≈1 s bound) for background indexing. | `waitFor`. |
| `packages/storage/store/test/sharing-units.test.ts` | 1 | `setTimeout(5)` then assert wake-ups / beacons (a beacon behind an async rights check with the directory down). | `waitFor` the wake-ups and beacons; the beacon wait runs while the directory is still down. |
| `packages/storage/store-sqlite/test/sqlite.test.ts` | 1 | `while (!syncs.length) setImmediate` could spin forever. | `waitFor`; the store-process ready/exit waits use `bounded`. |
| `packages/storage/store-postgres/test/notifier.test.ts` "keeps retrying an unreachable server" | 1, 4 | Slept 100 ms hoping for reconnects to `127.0.0.1:1`. | A local TCP server that drops every connection counts attempts; `waitFor` three. |
| `packages/storage/store-postgres/test/{driver,groupware}.test.ts` | 4 | Port 1 as the refused port. | `closedPort()`. `blocked()` polls through `waitFor`. |
| `conformance/blob/pack-bench.ts`, `conformance/store/sqlite-bench.ts` | 2 | `while (Date.now() < end)` could run no op on a stalled machine; `msgPerSec` rounds to 0 for a slow op. `bench.test.ts` asserted `msgPerSec > 0`. | Every loop runs at least once; rows carry `messages`; the test asserts `messages >= concurrency`. |
| `conformance/search/imap-server.ts:52` | 4 | Temp dir hard-coded to `/tmp`. | `os.tmpdir()`. |
| `notify/test/support.ts`, `blob-s3/test/s3mock.ts` | 4 | Local `freePort`/`until` copies. | `closedPort`, `waitFor` from `@haraka/testing`. |
| `conformance/store/notifier-kit.ts` `settle`, `search-fts5/test/imap-server.test.ts` client, `store-sqlite/test/{close,groupware}.test.ts` | unbounded | Awaited events with no bound (hang until the 300 s test timeout). | `bounded`. |

## Reviewed, unchanged

- Class 3: no production `src` in the area has a hard-coded date or year; `message-index/src/date.ts` maps two-digit years
  per RFC 5322 §4.3. Test dates are input data (RFC examples, Jan-Mar 2026 messages, the groupware window 2025-2028,
  S3 `LastModified` 2001/2026) or past dates compared with now (`age older 1 s`, `saveDate before 2000`). No local-time,
  locale or TZ use.
- Negative checks after a sleep (`notifier-kit` "closes", `queue/fs-store.test.ts` "not announced" 500 ms and "does
  not re-read" 100 ms, `blob-pack` "waits for another process's write lock" 30 ms): they can only pass falsely, never
  flake.
- `notify/test/ipc.test.ts:79` sleeps 50 ms so the publish usually hits a down hub; the test asserts nothing about it.
- `search-fts5/test/imap-server.test.ts:59` sleeps 50 ms between two SEARCHes; both answers are the same whether the
  index caught up or not.
- `blob-fs/test/crash.test.ts` `sleep(5)` before the `graceMs: 0` sweep: the files were written before the kill, many
  ms earlier.
- `conformance/model/sessions.ts` drains with one `setImmediate` before a command: a line arriving later is judged
  under the command's context, which is never stricter than "no command in progress".
- In-process notifier beacons (contract, groupware kit, `units.test.ts`) are microtasks: `setImmediate` is exact.
- `rpc-writes.test.ts` `setImmediate`: the behaviour under test is one write per loop turn.
- `conformance/crash/loop.ts`: the timed kill is the design; the kits above gate it on acknowledged work.

## Verification

The 35 changed or affected test files (storage packages, `test/conformance/{blob-kit,notifier-kit,sqlite-bench,store-oracles}`,
`imap/test/conformance-model.test.ts`): 20 runs in a row on macOS, 10 under 12 busy-loop processes (load average
about 190), and once each in `ubuntu:24.04` with `--cpus 2` (`/tmp/tf-storage/`): no failure. `npm run ci` on macOS.

## Left

- `conformance/crash/imap.ts` (not in this area) uses the same timed kill; `test/conformance/crash.test.ts:70` asserts
  `lmtp + append > 0`. The same arming (one acknowledged write in `start`) would make it exact.
