# WP-D2: recurrence and time-zone expansion

The `RecurrenceExpander` of [d0-dav](../d0-dav/README.md) and the instance index through it (research 09 §5, §7 D2).
Decisions: [DECISIONS.md](DECISIONS.md) (R1–R26); state and numbers: [STATUS.md](STATUS.md); requests to other owners:
[requests.md](requests.md).

## Entry points (`@haraka/groupware`)

| Export | What |
| --- | --- |
| `recurrenceExpander`, `createRecurrenceExpander({ maxWork? })` | `RecurrenceExpander.expand(event, range, { floatingTimeZone, limit, timeZones? })`: a lazy generator of `ExpandedInstance`s ascending by `utcStart`; `GW_LIMIT` past `limit` instances or `maxWork` steps |
| `withVTimezones(ical, base)` | a `TimeZoneSource` that reads TZIDs no IANA zone names from the object's own VTIMEZONEs |
| `vtimezoneZone(component)` | one VTIMEZONE as a `Zone` (`toUtc`/`toLocal` on wall-clock ms) |

The codec and parser use the expander by default (`createICalendarCodec({ expander: null })` turns it off, C34), so
`GroupwareParser.parseObject` (DAV, JMAP, the store's `parse` for `haraka store verify`) indexes every instance in the
window, recurring VTODOs included. CalDAV `expand`/`limit-recurrence-set`, free-busy and JMAP `expandRecurrences` call
`recurrenceExpander.expand` on the stored JSCalendar events with the calendar's time zone as `floatingTimeZone`.

## Files (`packages/storage/groupware/src/expand/`)

| File | Contents |
| --- | --- |
| `calendar.ts` | proleptic Gregorian day numbers, weeks under WKST, `YYYY-MM-DDThh:mm:ss` ⇄ local ms |
| `rrule.ts` | the RRULE engine: `occurrences(start, rule, budget, from, to)`, `workBudget` |
| `rules.ts` | JSCalendar `RecurrenceRule` and jCal RECUR → engine rule (RSCALE, SKIP) |
| `zones.ts` | `Zone`, `sourceZone` (hour-cached `TimeZoneSource`), `vtimezoneZone`, `withVTimezones` |
| `expander.ts` | `createRecurrenceExpander`: RDATE/EXDATE/overrides, THISANDFUTURE, durations, ordering, limits |
| `todo.ts` | a recurring VTODO as an expandable event |

## Sources (clean-room)

RFC 5545 (§3.3.5, §3.3.6, §3.3.10, §3.6.5, §3.8.4.4, §3.8.5), RFC 7529, RFC 7809, RFC 4791 §9.9,
draft-ietf-calext-jscalendarbis-24 and draft-ietf-calext-jscalendar-icalendar-31, H. Hinnant's public-domain date
algorithms. Oracles run as black boxes: `rrule` (BSD-3), `node-ical` (Apache-2.0), python-dateutil (BSD-3, through
`uv`). No server or library source was read.
