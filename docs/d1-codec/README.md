# WP-D1: the iCalendar and vCard codec

The parsers, serialisers and mappings behind the WP-D0 interfaces in `@haraka/groupware` (research 09 §7 D1).
Decisions: [DECISIONS.md](DECISIONS.md); state and numbers: [STATUS.md](STATUS.md); requests to other owners:
[requests.md](requests.md).

## Entry points (`@haraka/groupware`)

| Export | Implements |
| --- | --- |
| `icalendarCodec`, `createICalendarCodec({ expander? })` | `ICalendarCodec`: iCalendar ⇄ jCal, jCal ⇄ JSCalendar 2.0, `CalendarIndex` |
| `vcardCodec` | `VCardCodec`: vCard 3.0/4.0 ⇄ jCard, jCard ⇄ JSContact 2.0, `CardIndex` |
| `groupwareParser`, `createGroupwareParser({ expander? })` | `GroupwareParser`: validate and parse before `GroupwareStore.put`; iTIP messages |
| `parseICalendar`, `serializeICalendar`, `parseVCard`, `serializeVCard`, `toJSCalendar`, `fromJSCalendar`, `toJSContact`, `fromJSContact`, `calendarIndex`, `cardIndex` | the same steps as functions |
| `intlTimeZones`, `isIanaZone`, `ianaZoneFor`, `vtimezone` | IANA zones from Node's ICU (`TimeZoneSource`), TZID mapping, VTIMEZONE generation |

**D2 seam:** `createICalendarCodec({ expander })` and `createGroupwareParser({ expander })` take D2's
`RecurrenceExpander`. With it the index holds every instance in the window, COUNT rules get an end, and
`fromJSCalendar` tells an RDATE from a rule instance. Without it a recurring event indexes its first instance, RDATEs
and overrides only (C29).

## Files (`packages/storage/groupware/src/codec/`)

| File | Contents |
| --- | --- |
| `lines.ts` | byte-level unfolding, UTF-8/Windows-1252 decoding, content-line and parameter parsing (RFC 6868), folding at 75 octets |
| `values.ts` | TEXT escaping, DATE/DATE-TIME/DURATION/PERIOD/RECUR/UTC-OFFSET in jCal form (RFC 7265 §3.6) |
| `ical-types.ts`, `icalendar.ts` | iCalendar default value types; parse to and serialise from jCal |
| `vcard-types.ts`, `vcard.ts` | vCard default value types; parse to jCard with 4.0 types (D13), serialise as 3.0 or 4.0 |
| `jscal-in.ts`, `jscal-out.ts` | iCalendar ⇄ JSCalendar (draft-ietf-calext-jscalendar-icalendar-31) |
| `jscontact-in.ts`, `jscontact-out.ts` | vCard ⇄ JSContact (RFC 9555, RFC 9982) |
| `patch.ts` | JSON pointers, PatchObject, JSPROP |
| `cal-index.ts`, `card-index.ts` | `CalendarIndex` (RFC 4791 §9.9 spans, alarms, people, text) and `CardIndex` |
| `timezones.ts`, `vtimezone.ts`, `time.ts` | `intlTimeZones`, TZID → IANA, VTIMEZONE from ICU, durations, UUIDv5 |
| `parser.ts`, `index.ts` | the codec objects and `GroupwareParser` |

## Sources (clean-room)

RFC 5545, 7986, 9073, 9074, 9253, 7529, 5546, 4791, 7809, 6868, 7265, 6350, 2426, 7095, 6474, 6715, 8605, 9554,
9553, 9555, 9982, 9562; draft-ietf-calext-jscalendar-icalendar-31, draft-ietf-calext-jscalendarbis-24 (IETF archive,
2026-11-30); the CLDR windowsZones mapping (data). Oracles run as black boxes in tests: `node-ical` (Apache-2.0) and
`ical-generator` (MIT), devDependencies only. No other implementation's source was read.
