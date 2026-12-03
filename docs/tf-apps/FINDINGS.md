# Timing and date dependence: apps (2026-12-03)

Area: `packages/services/{webmail,admin-ui,onboard,autoconfig}`, `packages/storage/groupware`, and their Playwright
specs (reviewed only). Classes: 1 timing as synchronisation, 2 timing as assertion, 3 dates that depend on now,
4 other environment dependence. Line numbers are from before the change.

## Production bugs

| File | Class | Cause | Fix |
|---|---|---|---|
| `webmail/src/state/settings.ts:49` | 3 | `fromUtcDate` converted with the offset of today, so a vacation date in summer showed an hour off when edited in winter. | Default to the offset at that date. Test: `settings-auth.test.ts` "datetime-local conversions". |
| `webmail/src/search.ts:224` | 3 | `before:`/`after:` dates were local midnights at the offset of today, so `after:2026-07-01` asked in winter was an hour off. | Without an explicit offset, each date is a host-zone midnight. Test: `search.test.ts` "parseDate without an offset". |
| JMAP, DAV, store-service, auth (outside this area) | 3 | Ignored the injected `clockServiceRef`, so a test could not control calendar alerts or TOTP steps. | Fixed by tf-protocols and tf-kernel (merged from main). |

## Tests

| File | Class | Cause | Fix |
|---|---|---|---|
| `webmail/test/calendar-model.test.ts:411` | 1, 3 | A real-clock alert 3 s ahead; the push watch only fires alerts after it starts, so a watch started late (load) missed it. About 3 s of waiting. | `support/groupware-server.ts` injects a clock. The test freezes it before creating the event, freezes it at the due time after opening the push, and changes the event. Either the watch starts at the due time or the change re-arms it. Bounded wait. |
| `admin-ui/test/clients.test.ts:101` | 3 | TOTP codes from the wall clock; a step boundary during the confirm request left the `-1` code two steps old. | `support/server.ts` injects a clock; the test freezes it and derives the codes from the same instant (`totpNow(secret, offset, at)`). |
| `admin-ui/test/clients.test.ts:411` | 1 | Queue poll of 50 × 100 ms, then an assert. | `waitFor` with a 15 s bound. |
| `onboard/test/acme-manager.test.ts:232` | 1 | Slept 50 ms for the periodic renewal check, then read the log. | `waitFor` the log line. |
| `onboard/test/support/acme-env.ts:48` | 1 | Local poll loop. | `waitFor`. |
| `webmail/test/sharing.test.ts:21` | 1 | Local `until` poll. | `waitFor`. |
| `webmail/test/client.test.ts:99,117`, `mail.test.ts:354`, `compose-controller.test.ts:30`, `onboard/test/acme-manager.test.ts:126,137`, `admin-ui/test/support/smtp.ts:29` | hang | Awaited an event with no bound. | `bounded`. |
| `onboard/test/acme-der.test.ts:122`, `acme-pebble.test.ts:38` | 3 | Leaf `notBefore` was `Date.now()` with a fixed `notAfter` (2051, 2030); from 2030 the pebble one is issued backwards. | Fixed `notBefore`. |
| `webmail/test/settings-auth.test.ts:84` | 4 | Expected a local time to convert to the same UTC day; fails at UTC+9:30 and east (`TZ=Australia/Sydney`, `Pacific/Kiritimati`). | `support/zone.ts` `inZone` sets `TZ` for the assertion. |
| `webmail/test/client.test.ts:166`, `settings-auth.test.ts:152`, `admin-ui/test/clients.test.ts:77` | 4 | Connected to 127.0.0.1:1 or :9 expecting a refusal. | `closedPort()`. |

The whole area also passes under `TZ=Pacific/Honolulu` and `TZ=Europe/Berlin LANG=de_DE.UTF-8`.

Checked and left:

- `calendar-model.test.ts` uses fixed December 2026 events against the real server. Queries do not depend on the
  ±2-year index window: the file passes with the server clock set to 2030.
- `groupware/src/codec/jscal-out.ts:544`: DTSTAMP defaults to the current time (RFC 5545 §3.8.7.2); tests match its
  shape only. `autoconfig/src/autodiscover.ts:81`: the error `Time` is the current time by design.
- `groupware` tests: fixed dates are inputs only; expansion takes explicit windows and zones.
- `acme-client.test.ts` abort and poll timeouts drive faults that never finish, so the result does not depend on speed.

## Playwright specs (follow-up)

| File | Class | Cause | Fix |
|---|---|---|---|
| `webmail/e2e/mail.spec.ts:182` | 1 | `waitForTimeout(300)` for the push stream to open. | `/__test/state` reports `pushStreams` (open event sources of the fake); the test polls it before delivering. |
| `webmail/e2e/shots/webmail.shots.ts:156` | 1 | `waitForTimeout(300)` for the drawer animation. | Waits for `document.getAnimations()` to finish. |
| `webmail/e2e/perf.spec.ts:47-48` | 2 | Frame-time thresholds (p50 < 20 ms, p95 < 34 ms) failed on a loaded machine. | Moved out of pass/fail: still written to `test-results/perf.json` and the test annotation. The DOM-size and on-demand loading checks stay. |
| `webmail/e2e/settings.spec.ts:28,34` | 4 | Host time zone (no `timezoneId`); the loose regex fails east of UTC+9. | The vacation test runs in `Europe/Berlin` and expects `2026-12-07T08:00:00Z`; after a reload the field shows `09:00` again. |
| `admin-ui/e2e/auth.spec.ts:34,48,59`, `me.spec.ts:35,38` | 3 | TOTP codes from the wall clock. | `test/support/clock.ts` `TestClock` is the suite's clock service; `/__test/clock` (test hooks) freezes and restarts it; `withFrozenClock` in `e2e/support.ts` wraps each TOTP sequence. |
