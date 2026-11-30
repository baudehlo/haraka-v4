# d2-recur decisions

WP-D2 (research 09 §5, §7): recurrence and time-zone expansion, and the instance index through it. Each row: the
decision, why, the main alternative, and where to change it. The D0 (D1–D29) and D1 (C1–C39) decisions stand.

## Engine and time

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| R1 | Our own RRULE engine (`expand/rrule.ts`), no `rrule` at runtime | `rrule` 2.8.1 fails our oracles: BYSETPOS on unsorted or filtered sets, MINUTELY with BYHOUR, duplicates; it never returns from a rule no instance meets, has no lazy iterator, no jump to a range, no work bound and no RFC 7529 SKIP. The engine is ~300 lines on the dateutil period model (a set per period, BYSETPOS on it) | `rrule` behind a wrapper (09 §5) | `occurrences()` is the only engine entry |
| R2 | Wall-clock arithmetic on "local ms" (proleptic Gregorian day numbers, Hinnant's algorithms); zones only at the edges, through `TimeZoneSource` (Intl, full ICU) | exact, allocation-free, no Temporal needed. Node 24.12 has no Temporal (`typeof Temporal === 'undefined'`), and the polyfill would add a dependency for what `Intl` already answers | `@js-temporal/polyfill` (ISC) | `zones.ts` `sourceZone` |
| R3 | Offsets are cached per hour boundary for each `expand` call: equal offsets at both ends of an hour hold for the whole hour | an `Intl` offset costs microseconds; a 100k-instance index needs millions without it | ask `Intl` per instance; cache transitions globally | `sourceZone` |
| R4 | A DST gap moves the time forward by the gap, an overlap takes the first instant (RFC 5545 §3.3.5); the instance keeps its wall-clock recurrence id. Pacific/Apia's missing 2011-12-30 therefore lands on the instant of the 12-31 instance: both are kept, they have different recurrence ids | the RFC rule, applied literally; dropping one would lose an id a client may override | drop or merge colliding instances | `toUtcBy` |
| R5 | Durations: days and weeks are nominal (added on the wall clock, then converted), hours/minutes/seconds exact (RFC 5545 §3.3.6) | `P1D` across a DST change is 23 or 25 hours, `PT24H` is 24 | everything exact | `endOf` |
| R6 | Floating and all-day events are read in `opts.floatingTimeZone`; an unknown floating zone falls back to UTC. A TZID neither the source nor the event's own VTIMEZONE knows is read as floating (C35) | the caller knows the calendar's zone (CalDAV `calendar-timezone`, JMAP `timeZone`); the index passes `Etc/UTC` (D12) | refuse | `expandEvent` `zoneFor` |

## Rules

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| R7 | DTSTART is always the first instance and counts towards COUNT, even when the rule does not generate it | RFC 5545 §3.8.5.3 ("always counts as the first occurrence"; the Friday-the-13th example needs an EXDATE for it) and JSCalendar §4.3.3. dateutil and `rrule` drop it | follow dateutil | `occurrences` first `yield` |
| R8 | BYDAY values are a union: `BYDAY=TU,-2TH` is every Tuesday plus the second-to-last Thursday | RFC 5545 §3.3.10 defines a list of days. dateutil and `rrule` intersect plain and numbered values (that rule yields nothing there) | intersect, like dateutil | `dayMatches` |
| R9 | BYxxx parts the RFC table marks N/A for a frequency (BYYEARDAY in DAILY, BYMONTHDAY in WEEKLY, ...) limit; numbered BYDAY outside MONTHLY/YEARLY counts as plain; BYHOUR/BYMINUTE/BYSECOND values out of range are dropped | lenient on input clients write (D1 keeps every value, parsed.ts); dateutil does the same | refuse the object | `occurrences` |
| R10 | Known deviations from dateutil, all RFC readings: R7, R8; BYSETPOS counts the whole first week (dateutil starts the first WEEKLY set at DTSTART, while the RFC's MONTHLY BYSETPOS example counts days before DTSTART); BYWEEKNO under a non-Monday WKST numbers each week once by the four-day rule (dateutil, under WKST=FR, calls 2002-12-27..31 week 52 and 2003-01-01..02, the same week, week 53) | the differential reports these as "known" and fails on anything else | match dateutil | `test/oracle/dateutil-diff.ts` `knownDeviation` |
| R11 | RFC 7529: `RSCALE=GREGORIAN` with SKIP moves invalid BYMONTHDAY days (forward: the next valid day; backward: the previous) when no BYDAY/BYYEARDAY/BYWEEKNO is given; a leap month (`5L`) never matches in Gregorian. Other RSCALEs (HEBREW, CHINESE, ...) are not expanded: the series has its start and explicit instances only | Gregorian SKIP is cheap; other calendars need month arithmetic in each calendar (Intl can only convert dates) | expand via Intl calendar conversion | `engineRule` returns null |
| R12 | Several RRULEs merge (RFC 5545 allows them; D1 keeps the extra ones in `iCalendar.properties`); their UTC UNTIL is compared in the series' wall time. EXRULE (RFC 2445 only) is not applied | RFC 5545 removed EXRULE; no current client writes it | apply EXRULE | `rulesOf` |
| R13 | Expansion stops at the year 9999 (RFC 5545 §3.3.4 DATE range) | the end of representable dates | no bound | `END_DAY` |

## Series

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| R14 | The expander reads JSCalendar only: RDATEs and overrides are `recurrenceOverrides` keys, EXDATEs `{excluded: true}` (also with extra keys). A key the rule does not generate adds an instance (JSCalendar §4.3.4) | D0's interface; D1 maps every RDATE/EXDATE/RECURRENCE-ID there | a second jCal path | `expandEvent` |
| R15 | RECURRENCE-ID;RANGE=THISANDFUTURE: every later instance without its own override takes that override's patch and its start shift; the latest such override before an instance wins; an instance with its own override takes only its own patch (applied to the master) | RFC 5545 §3.8.4.4; D1 diffs each override against the master, so its patch is complete relative to the master | apply ranges cumulatively | `futures`, `instance` |
| R16 | `ExpandedInstance.event` is built on first read (a getter) and cached; it carries `recurrenceId`/`recurrenceIdTimeZone`, no rule, overrides, extra RRULEs, RDATE markers or RANGE | the index reads only times; CalDAV `expand` and JMAP `expandRecurrences` read events | build every event | `instanceOf` |
| R17 | Lazy and windowed: a generator; without COUNT the rule jumps to the period before the range; it stops after the range end (plus a day in a zone with DST). Instances are reordered by UTC start through a buffer that holds a day of rule instances in a zone with DST, none in a fixed-offset zone | ascending `utcStart` is the contract; overrides and gaps can reorder starts | sort a full list | `expandEvent` |
| R18 | Two limits, both `GW_LIMIT`: `opts.limit` instances yielded, and `maxWork` (default 2,000,000 periods plus candidates per call, `createRecurrenceExpander({ maxWork })`) | a COUNT rule from 1900 or a rule no instance meets must not spin; GW_LIMIT maps to CalDAV max-instances / JMAP `cannotCalculateOccurrences` | one limit | `DEFAULT_MAX_WORK` |

## Time zones and wiring

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| R19 | A VTIMEZONE is evaluated from its observances: onsets from DTSTART, RDATE and RRULE (UNTIL in UTC) in TZOFFSETFROM; before the first onset its TZOFFSETFROM. Onsets are generated 50 years at a time, as far as asked | RFC 5545 §3.6.5; matches ICU for the RFC's New York definition 1967–2040 | precompute a fixed range | `vtimezoneZone` |
| R20 | The object's VTIMEZONE is used only for a TZID no IANA zone (or alias, path tail, Windows name) names; IANA names use ICU even when a VTIMEZONE is attached | D1 keeps VTIMEZONEs only for those (C22); ICU's data is current where a client's copy may be stale. RFC 7809 §3 lets the server use its own definition for IANA names | always prefer the client's VTIMEZONE | `customZones` |
| R21 | The codec and parser default to `recurrenceExpander`; `createICalendarCodec({ expander: null })` gives the C34 index. Both wrap the zone source with the object's VTIMEZONEs (`withVTimezones`), so a custom TZID is no longer floating (C35) and RDATE/UNTIL convert in its zone | every caller wants expansion; d7-jmapcal keeps the same exports | callers opt in | `CodecOptions.expander` |
| R22 | A recurring VTODO expands as an event built from it: DUE is the end after DTSTART, or the anchor without one; no length means zero (RFC 4791 §9.9) | JSCalendar 2.0 has no Task (D14); the conversion reuses D1's | a jCal expansion path | `todoSeries` |
| R23 | The index treats a COUNT rule too large to walk (past 100,000 instances or the work limit) as unbounded (`end: null`) | null is a safe upper bound (C34); refusing the PUT would be wrong when the window itself is small | refuse | `lastEnd` |

## Tests and oracles

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| R24 | Goldens: every RFC 5545 §3.8.5.3 example through the real codec path. The HOURLY;UNTIL=19970902T170000Z example lists 15:00 EDT, which is after UNTIL (19:00Z); we give 09:00 and 12:00 | the examples are the agreed meaning; the third instance contradicts the rule | follow the text | `expand-rfc5545.test.ts` |
| R25 | DST goldens for New York, London, Lord Howe (30 minutes), Apia (skipped day) and São Paulo (DST removed 2019), with UTC instants worked out by hand | the cases 09 §5 names | compare with an oracle only | `expand-zones.test.ts` |
| R26 | Property tests in `npm test`: `rrule` (BSD-3, devDependency) on the rule shapes it gets right; `node-ical` (Apache-2.0, already a devDependency) for zoned series with EXDATEs across DST; a self-consistency property (any sub-range equals the whole expansion filtered) that covers BYSETPOS, jumps and reordering. The dateutil differential runs outside `npm test` (needs `uv`/Python) | rrule and node-ical run in-process; dateutil is the reference implementation of the period model | dateutil in CI | `test/oracle/dateutil-diff.ts` |
