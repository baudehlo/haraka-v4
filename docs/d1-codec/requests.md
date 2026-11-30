# d1-codec requests to other owners

| To | Request | Why |
| --- | --- | --- |
| root `CHANGELOG.md` | add `- feat: add groupware iCalendar/vCard codec` | WP-D1 entry |
| `docs/decisions/README.md` | add a row pointing at docs/d1-codec/DECISIONS.md (C1–C39: codec tolerances, JSCalendar/JSContact mapping, index without expansion) | one index of decisions |
| D2 | build on `createICalendarCodec({ expander })` / `createGroupwareParser({ expander })`; the index then expands recurring VEVENTs and `fromJSCalendar` tells RDATEs from rule instances. VTIMEZONE evaluation for non-IANA zones (C35) and recurring VTODOs are D2's | D1/D2 split (09 §7) |
| D7 | JSCalendar → iCalendar marks RDATEs through `iCalendar.convertedProperties['recurrenceOverrides/<id>']` (C16); JMAP-created overrides that are new dates need it or D2's expander | without expansion the codec cannot tell |
