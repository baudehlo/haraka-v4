# d2-recur STATUS

Branch `d2-recur`. Owns `packages/storage/groupware/src/expand/**`, its tests (`packages/storage/groupware/test/expand-*.test.ts`,
`test/support/{expand,rule-arb}.ts`, `test/oracle/`) and the D2 wiring in `packages/storage/groupware/src/codec/{parser,cal-index}.ts`
(parent's go-ahead, d1-codec finished).

## Done

- RRULE engine: every RFC 5545 §3.3.10 part (BYSETPOS, BYWEEKNO with WKST, BYYEARDAY, numbered BYDAY in month/year,
  sub-daily frequencies), COUNT/UNTIL in the series' wall time, DTSTART always first, several RRULEs, RFC 7529
  `RSCALE=GREGORIAN` with SKIP; lazy, jumps to the range, bounded by `limit` and `maxWork` (`GW_LIMIT`), stops at 9999.
- Series: RDATE (DATE, DATE-TIME, PERIOD), EXDATE, overrides, RANGE=THISANDFUTURE, override time zones, all-day and
  floating, DST gaps (forward) and overlaps (first), nominal days, lazily built instance events.
- VTIMEZONE evaluation for TZIDs no IANA zone names (RFC 5545 §3.6.5 incl. RDATE and UNTIL observances), in the
  expander and, through `withVTimezones`, in the codec and index (C35 closed for objects that carry their VTIMEZONE).
- Index: codec/parser default to the expander; recurring VTODOs (DTSTART/DUE/DURATION) expand; COUNT ends; a COUNT too
  large to walk is unbounded.
- Oracles: the 39 RFC 5545 §3.8.5.3 examples (42 rules) as goldens; DST goldens (New York, London, Lord Howe, Apia,
  São Paulo); RFC New York VTIMEZONE = ICU offsets 1967–2040; fast-check vs `rrule` (300 rules) and `node-ical`
  (150 zoned series with EXDATEs); a sub-range self-consistency property (300 rules incl. BYSETPOS); the dateutil
  differential: 3,000 rules, 0 disagreements outside the known deviations (R10), 1,000 mixed-BYDAY rules all known.
- Coverage: `packages/storage/groupware/src/**` 100% lines, branches, functions (package-scoped run).

## Gaps

- Non-Gregorian RSCALE (HEBREW, CHINESE, ...): the rule is not expanded; the series keeps its start and explicit
  instances (R11).
- EXRULE (RFC 2445) is not applied (R12).
- A DATE UNTIL on a DATE-TIME series ends at 00:00 of that day (D1 converts it so); some clients mean the whole day.
- An EXDATE whose value type differs from DTSTART (DATE against DATE-TIME) matches no instance.
- An IANA-named TZID with an attached, different VTIMEZONE uses ICU's rules (R20).
- CalDAV/JMAP use the expander only once s-server passes it to them (requests.md).

## Re-run

```sh
node --test packages/storage/groupware/test/expand-*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/storage/groupware/src/**' packages/storage/groupware/test/*.test.ts
node packages/storage/groupware/test/oracle/dateutil-diff.ts 3000 11          # needs uv; ~3 min
node packages/storage/groupware/test/oracle/dateutil-diff.ts 1000 12 --mixed
npm run ci
```
