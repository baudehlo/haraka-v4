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

## Seen, not mine (surfaced, not fixed)

- IMAP IDLE start can lose a wake-up: `#idleStart` awaits `#sync` before it sets `#idle`; a beacon arriving during that
  sync sets `#dirty` but schedules no `#idleUpdate`, so the change is reported only with the next change or command
  (`packages/imap/src/session/session.ts`). The matrix test does not hit it (it appends after `+ idling`).

## Re-run

- `node --test --test-name-pattern=toobusy packages/plugin-bundled/test/bundled.test.ts`
- `node --test --test-name-pattern=supervisor packages/haraka/test/cli.test.ts`
- `node --test --test-name-pattern='postgres store' packages/imap/test/sharing-matrix.test.ts` (Docker)
- `node --test packages/ban/test/redis-kv.test.ts` (Docker)
- Loop under load: `/tmp/x-flaky2/loop.mjs <outdir> <runs> <cpu-hogs> -- <command>` (not committed).

`npm run ci` on the merged branch: green (5749 tests, 0 failures), run alongside loops 1, 2 and 4.
