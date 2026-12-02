# x-flaky2 status

Four tests that failed under CI load and passed alone. Each is fixed by its cause; no retries, no longer sleeps.

| # | Test | Verdict | Cause | Fix |
| --- | --- | --- | --- | --- |
| 1 | plugin-bundled `bundled.test.ts` toobusy "measures a quiet loop as no lag" | test bug | a 20 ms meter on the real clock; on a loaded host the OS runs the process late, timers fire late, and that lateness is lag (as in toobusy-js, which v3 used) | `lagMeter(intervalMs, now)` takes a clock (D: K1); the test checks 0 lag for on-time ticks and the 1/3 dampening for late ones, exactly |
| 2 | haraka `cli.test.ts` "cluster: starts N workers, …" (and reuseport) | product bug and test bug | `reload()` sent SIGHUP to a worker that had not yet installed its handler; SIGHUP's default action ended it (the hup file lacked its id). The real worker installs the handler only after `createServer` + `listen`, so a reload during a worker start killed that worker and restarted it with backoff | workers send `WORKER_READY` over IPC once they handle SIGHUP; the supervisor holds SIGHUP until then (D: K2). Test waits for both workers' `ready` lines (polls end on success, 30 s bound), no fixed 300 ms sleep. New test "holds a reload for a starting worker until it is ready" (fails before the fix: both workers die, the hup file stays empty) |
| 3 | imap `sharing-matrix.test.ts` `imap.notify`, Postgres store | test bug | the update path (in-process beacon, then the sharee's rights check and `changesSince`, both Postgres queries) took more than the 1 s window when Postgres answered slowly | an expected update is awaited up to 10 s and ends on arrival; an unexpected one is looked for during 1 s (D: K3). IDLE's `+` and tagged OK waits 2 s → 10 s (end on arrival) |
| 4 | ban `redis-kv.test.ts` TTL checks | test bug | `TTL` rounds the remaining time to the nearest second and was read through `docker exec`: an exec slower than 0.5 s turns EX 1 into `0` (accepted were only `1`/`-2`); slower than 1.5 s fails `> 98` | `assertTtl(key, seconds, since)`: TTL within `[seconds - elapsed s, seconds]`, `-2` only once `seconds` have passed (D: K4) |

## Reproduction

| # | Before the fix | After |
| --- | --- | --- |
| 1 | failed 1 of the first 4 runs (`lag() < 20` false) with 4 CPU hogs, machine load ~50 | 20/20 with 4 CPU hogs; 20/20 alongside `npm run ci` |
| 2 | the new test fails deterministically on the old supervisor (both workers end by SIGHUP; hup file empty after 30 s); a worker that never reports ready gives the same `/1/` failure in the old test | 20/20 with 4 CPU hogs; 20/20 alongside `npm run ci` |
| 3 | 20/20 passed under ambient load (not reproduced by repetition). Reproduced with a TCP proxy that delays Postgres answers by 600 ms during the notify wait: old test fails (`imap.notify: allowed before the revocation`, got `no update`) | same proxy: passes; 20/20 after `npm run ci` ended (other agents' load, load average ~32) |
| 4 | 40/40 passed under CPU load (host load does not slow Docker's VM). Reproduced with a `docker` shim that delays `exec`: +0.7 s fails "get, set with EX", +1.6 s also fails "incr sets the TTL" | same shim at +0.7 s and +1.6 s: passes; 20/20, the first runs alongside the end of `npm run ci` |

Load numbers: load average 47–55 on 12 cores during the runs (other agents' CI); `docker exec` measured 38–153 ms at the time.

## Changes missed while a session starts following them (parent's follow-up to R2)

Each place a session reads state and then starts listening for changes was checked for a change committed in between.
Each real gap now subscribes first and then reads, or re-checks after subscribing (D: K5). Each test makes the change
right after the read (a store wrapper or a patched sharing read) and failed before its fix.

| Where | Gap | Fix | Test |
| --- | --- | --- | --- |
| IMAP SELECT/EXAMINE | watch started after `select` read the mailbox: a change in between was never reported (not even by NOOP: no beacon, `#dirty` false) | watch before `select`; unwatch on failure | `imap/test/change-gaps.test.ts` SELECT |
| IMAP IDLE | a beacon during IDLE's first sync set `#dirty` before `#idle` was set, so no update ran until the next change | after `+ idling`, run an update if `#dirty` | change-gaps IDLE |
| IMAP NOTIFY SET (and accounts NOTIFY follows later) | an account's watch started after its cursor was read | watch before reading the cursor | change-gaps NOTIFY SET |
| IMAP NOTIFY SET access | a grant while NOTIFY SET read the accounts came before `onAccess` was set | run `onAccess` once after setting it | `imap/test/notify-access-gap.test.ts` |
| JMAP push hub (EventSource, WebSocket, Web Push) | the start states were read before the watch and the listener were in place | re-check each account after the listener is added (`#notify`) | `jmap/test/push-gaps.test.ts` email |
| JMAP groupware push tokens (`Groupware.watch`) | the cached tokens were read before the groupware watch started; a re-check read the stale cache | after subscribing, `changesSince` per kind from its token; a kind with changes moves to the newest token | push-gaps address book (fails with the hub fix alone) |
| JMAP push access following (`subscribeUser`) | an access change before `follow` was added to `onAccess` | after adding it, compare the account list and follow if it differs | `jmap/test/sharing-api.test.ts` "follows a share granted while the push channel starts" |
| JMAP calendar alerts access following (`watchAlerts`) | same as above | `onAccess` added before the first `follow`; follows run in order | none: no read between the two to hook without counting internal calls; same pattern as the test above |

Checked, no gap:

- `CalendarAlerts.watch`: watches, then reads (`arm()` after `#gw.watch`).
- POP3: no change listening (a maildrop snapshot at login, RFC 1939). DAV sync: token-based, no listener. ManageSieve:
  none.
- Postgres notifier: NOTIFYs before LISTEN are covered by the resync beacon it sends on every (re)connect.
- Credential holds (IMAP `#holdLogin`, JMAP `holdCredentials`): the login's generation is read at authentication, and
  each check compares against it. An event before the subscription only waits for the next periodic check
  (`recheckMs`, 60 s), which is already the guarantee for changes made in other processes.

## Re-run

- `node --test --test-name-pattern=toobusy plugins/plugin-bundled/test/bundled.test.ts`
- `node --test --test-name-pattern=supervisor packages/kernel/haraka/test/cli.test.ts`
- `node --test --test-name-pattern='postgres store' packages/protocols/imap/test/sharing-matrix.test.ts` (Docker)
- `node --test plugins/ban/test/redis-kv.test.ts` (Docker)
- Loop under load: `/tmp/x-flaky2/loop.mjs <outdir> <runs> <cpu-hogs> -- <command>` (not committed).

`npm run ci` on the merged branch: green (5749 tests, 0 failures), run alongside loops 1, 2 and 4.
