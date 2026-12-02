# d1-codec STATUS

Branch `d1-codec`. Owns `packages/storage/groupware/src/codec/**`, its tests (`packages/storage/groupware/test/codec-*.test.ts`,
`test/support/codec.ts`, `test/fixtures/rfc-corpus.json`) and `docs/d1-codec/**`. Docs: [README.md](README.md),
[DECISIONS.md](DECISIONS.md), [requests.md](requests.md).

## Done (WP-D1)

- iCalendar (RFC 5545, 7986, 9073, 9074, 9253, VTIMEZONE, VTODO, VJOURNAL, VALARM, VFREEBUSY) and vCard 3.0/4.0
  (RFC 2426, 6350, 9554) parse to jCal/jCard (RFC 7265, 7095) and serialise back: byte-level unfolding, folding at 75
  octets without splitting UTF-8, TEXT escaping, RFC 6868 carets, value types, unknown properties kept raw. Client
  tolerances are C1–C10 in DECISIONS.
- vCard 3.0 ⇄ 4.0 on read and write, Apple forms included (C8).
- iCalendar ⇄ JSCalendar 2.0 per draft-ietf-calext-jscalendar-icalendar-31, lossless through the `iCalendar`
  property: participants, alerts, locations, VLOCATION/PARTICIPANT, links, recurrence rules, RDATE/EXDATE and overrides
  as patches, JSID/JSPROP, time zones with VTIMEZONE generation from ICU.
- vCard ⇄ JSContact 2.0 per RFC 9555/9982, lossless through `vCardProps`/`vCardParams`/`vCardName`; JSCOMPS, PROP-ID,
  X-ABLabel, JSPROP.
- `CalendarIndex` (RFC 4791 §9.9 spans, FBTYPE, recurrence summary, alarms with REPEAT, organizer/attendees, text) and
  `CardIndex`; `GroupwareParser` with the RFC 4791 §4.1 checks and iTIP messages.
- The D2 seam: `createICalendarCodec({ expander })`, `createGroupwareParser({ expander })`.

## Numbers

- 461 tests in `packages/storage/groupware/test` (codec: 450), all green; `packages/storage/groupware/src/**` at 100% lines, branches
  and functions (it is on the 100% list).
- RFC corpus: 7 RFC 5545 calendars, 96 RFC 5545 property/RRULE examples, 15 RFC 6350 and 2 RFC 2426 vCards, 71 RFC 6350 and 31
  RFC 2426 property examples round-trip (one RFC 5545 erratum is refused); the 79 conversion figures of
  draft-ietf-calext-jscalendar-icalendar-31 hold in both directions (one documented round-trip deviation, three
  Group-only figures out of the event view); the 53 RFC 9555 figures hold except the listed errata and deviations
  (Figures 3, 4, 5, 9, 24, 50, 51, 53).
- Oracles (fast-check, 200 runs each): node-ical reads our output with the same instants, durations, summaries and
  rules; we read ical-generator's output with the same fields. Property tests: iCalendar and vCard tree round trips,
  JSCalendar and JSContact round trips, generated VTIMEZONEs against ICU offsets in 10 zones 1990–2038.

## Gaps

- Recurrence expansion is D2's: without the expander the index holds the first instance, RDATEs and overrides only
  (C34); non-IANA VTIMEZONEs are not evaluated, such times index as floating (C35).
- LANGUAGE/ALTID alternatives are not turned into JSContact `localizations` (C27); vCard GEO/TZ stay in `vCardProps`
  (C28).
- VCALENDAR-level properties have no JSON form because the contract returns events, not a Group (C13).
- vCard 2.1 quoted-printable is not decoded.

## Re-run

```sh
node --test 'packages/storage/groupware/test/*.test.ts'
node --test --experimental-test-coverage --test-coverage-include='packages/storage/groupware/src/**' 'packages/storage/groupware/test/*.test.ts'
npm run ci
```
