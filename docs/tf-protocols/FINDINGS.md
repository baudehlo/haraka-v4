# Timing flakes and hard-coded dates (tf-protocols, 2026-12-03)

Area: `packages/protocols/{imap,pop3,managesieve,jmap,dav,mcp,sieve}` and `conformance/**` except tf-storage's
(`store`, `blob`, `search`, `server/queue`, `crash`). Waits use `@haraka/testing` (`bounded`, `waitFor`).

Classes: 1 timing as synchronisation, 2 timing as assertion, 3 hard-coded dates against the clock, 4 other environment
dependence, P production.

## Fixed

| File:line | Class | Cause | Fix |
|---|---|---|---|
| `jmap/src/service.ts`, `dav/src/service.ts`, `dav/src/scheduling/inbound.ts:172` | P | The JMAP and DAV services, and the iMIP inbound plugin, read `Date.now()`, never `clockServiceRef`. | Read the clock service (commit 236e53aa). |
| `imap/src/service.ts`, `sieve/src/services.ts`, `mcp/src/service.ts` | P | Same: INTERNALDATE, vacation periods, SRS stamps, MCP state TTL and rate window used the real clock. | Read `clockServiceRef`. Tests: IMAP INTERNALDATE, SRS stamp. |
| `dav/src/caldav.ts:107` | P | Beyond the index window, a time-range filter on an override or master matched the whole object's expanded instances: a time-range plus SUMMARY filter matched the master's slot with the override's SUMMARY. Found by running the suite with the clock 5 years ahead. | Count only the component's own instances. Test: `caldav.test.ts` "an override answers for its own instance beyond the index window too". |
| `sieve/test/delivery.test.ts:147,314` | 3 | The deliverer stamped SRS addresses with the test clock (2026-11-29); the test reversed them with the real clock. Fails from 2026-12-20 (21-day SRS lifetime). | Reverse with the test clock. |
| `dav/test/support.ts`, `dav/test/sharing-server.ts` | 3 | Fixtures with 2026 events, the index window around the real now (±730 days): free-busy, alarm and override answers change from 2028. | `FIXED_NOW` (2026-01-01) for `davFixture`, `schedulingFixture` and the sharing server's clock. |
| `jmap/test/matrix/world.ts`, `sharing-api.test.ts:556`, `sharing-matrix` `jmap.availability` | 3 | 2026 events against the real-time index window. | The matrix server's clock starts at 2026-01-01 and runs at real speed (`w.now()`). |
| `jmap/test/sharing-api.test.ts:929` | 1 | Alert due `Date.now() + 2.5 s`, set before the push stream opened; a watch that starts later never fires it. | Open the stream, wait for its first bytes (they follow the alert watch), then set the alerts. |
| `jmap/test/calendars/alerts.test.ts:39,69` | 1 | Unbounded `while (!ready)`; 8 s poll for the alerts. | `waitFor`. |
| `jmap/test/push.test.ts:185` | 1 | 50 ms wait after verification; the subscription is live when the call returns. | Removed. |
| `jmap/test/push.test.ts:357` | 1 | 200 ms wait, then asserted the refused verifications were logged. | Wait for the three log lines. |
| `jmap/test/http.test.ts:141` | 1 | 50 ms for the slow request to hold the only slot. | Retry an effect-free `Core/echo` until it gets the limit. |
| `jmap/test/security.test.ts:233` | 1 | 20 ms for the server to see the WebSocket close; unbounded account poll. | Wait for the server's `websocket closed` log line and the account. |
| `jmap/test/calendars/gw.test.ts:120` | 1 | 10 ms for the groupware watch; 500 ms poll for the call. | A store proxy signals the watch; `waitFor`. |
| `jmap/test/lifecycle.test.ts:174,227,232` | 1 | Polling loops. | `waitFor`. |
| `jmap/test/{push,push-gaps,contacts-store,sharing-api}.test.ts` | 1 | Local `until` copies. | `waitFor`. |
| `imap/test/faults.test.ts:77,84` | 1 | 100 ms for the IDLE and NOTIFY sync to hit the failing store. | `faultyStore` resolves `tripped(name)` when a fault is thrown. |
| `imap/test/session.test.ts:116` | 1 | 100 ms for the closed session to be uncounted. | Pass `ImapShared`; wait for its counts. |
| `imap/test/session-edges.test.ts:166`, `hooks.test.ts:85` | 1 | 50 ms for the session to end. | `waitFor` the session set and `imap_disconnect`. |
| `imap/test/compress.test.ts:203,225` | 1 | 2 s poll; 1 s bound for the IDLE push. | `waitFor`; 10 s bound. |
| `pop3/test/session.test.ts:306,331`, `two-sessions.test.ts:66` | 1 | 50 ms for the per-IP count, the maildrop lock, the session end. | Pass `Pop3Shared`; wait for it or the log line. |
| `pop3/test/sharing.test.ts:38` | 1 | 5 s poll that returned a partial line. | `waitFor`. |
| `managesieve/test/session.test.ts:243,269` | 1 | 20 ms for the log line; 30 ms for LISTSCRIPTS to reach the store. | `waitFor`; the store signals the call. |
| `managesieve/test/suite.test.ts:98`, `support.ts:209` | 1 | 5 s poll returned the last value without failing; 5 s reply bound. | `waitFor` with the last value in the failure; 15 s. |
| `sieve/test/fuzz.test.ts:147,158` | 2 | Asserted pathological regex and wildcard matches end in 2 s. | Assert the result (implicit keep); the test timeout bounds a backtracking matcher. |
| `conformance/clients/imap-raw.ts` | 1 | `run`, `pipeline` and `greeting` waited forever; a run on a closed connection hung the file. | Fail on close, and after 30 s, naming the command. |
| `conformance/sharing/invariants-kit.ts:183,217` | 1 | 5 ms for beacons and access events (Postgres: NOTIFY). | An account-level probe beacon, as `matrix-kit`; `waitFor` the access events. |
| `conformance/sharing/matrix-kit.ts:356` | 1 | Unbounded wait for the probe beacon. | `bounded`. |
| `conformance/smtp/diff.ts:394` | 1 | Replies are grouped by quiet time (60 ms in the test); a slow reply shifted into the next step and read as a difference. | A difference counts only if a run with 4× the quiet time repeats it. Test: "reports a difference that a slower run repeats". |
| `test/conformance/smtp.test.ts:77-109` | 1 | Unbounded `while` polls. | `waitFor`. |
| `test/conformance/model.test.ts:215` | 1 | 50 ms for two pipelined replies. | Wait for each. |
| `test/conformance/jmap-server.test.ts:111` | 1 | 50 ms for the server to stop. | Wait until a request is refused. |
| `conformance/e2e/suite.test.ts:719,722` | 1 | 500 ms after SIGTERM before the rest of DATA; 300 ms before an assert. | Wait for the `draining` log line; removed. |
| `conformance/crash/imap.ts:213` | 2 | The kill landed a fixed time after the server was ready; under load before any acknowledged write. | `start` makes one acknowledged LMTP delivery (in the ledger) before the kill timer, as tf-storage's crash kits. |
| `conformance/e2e/dav.test.ts` | — | Not timing: expected one address book; the Directory book (`directory_book`, default on, SH34) is the second. Not in `npm test`. | Expect both. |

## Left as they are

- Absence windows, which cannot fail falsely (an unexpected event arriving late passes): `jmap/test/push.test.ts:133`,
  `security.test.ts:42,236`, `sharing-api.test.ts` and `alerts.test.ts` (300 ms after the alert),
  `conformance/e2e/suite.test.ts:560`, `RawImap.waitLine(n)` expecting `null`.
- `jmap/test/push/websocket.test.ts:158,284`: the waits split bytes into separate TCP reads; coalesced reads still pass.
- `jmap/test/sharing-api.test.ts:1083`: 25 ms past a 10 ms `membership_ttl`; timers never fire early.
- `conformance/model/sessions.ts`: `setImmediate` before draining unsolicited lines; a late line is checked in the
  next command's (looser) context.
- `conformance/sharing/crash-kit.ts`, `conformance/imap/{fuzz,perf}.ts`, `conformance/*/` container readiness polls:
  time is the behaviour (random kill points, benchmarks, startup deadlines).

## Production behaviour found, not changed

Beyond the instance index window (now ± `dav.ini [index]`, 730 days), found with the clock moved 5 years:
- Free-busy (CalDAV REPORT, scheduling outbox, JMAP `Principal/getAvailability`) returns no busy time for events outside
  the window, also with the expander.
- A VALARM time-range filter matches every object (`caldav.ts:111` returns true).
Both answer correctly inside the window, where every test now runs. Fixed on `m-mtaauth` (docs/d4-dav/DECISIONS.md V44):
free-busy, the scheduling outbox and `Principal/getAvailability` expand beyond the window, and a VALARM time-range
answers from the expanded instances' triggers.

## Method

- The area's tests with `Date` shifted (an `--import` that offsets `Date.now()` and `new Date()`) by 30, 400, 900
  days and 5 years, and under `TZ=Pacific/Kiritimati` and `TZ=America/St_Johns`.
- The 41 changed test files plus the tests of the changed kits (751 tests): 20 runs, 10 runs with 12 busy-loop
  processes on 12 cores, once in `ubuntu:24.04` (Node 24.23, `--cpus 2`); `npm run ci` on macOS. The machine also
  carried the other branches' test runs (load average up to 160) during the first 20 runs.
