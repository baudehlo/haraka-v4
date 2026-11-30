# d7-jmapcal requests to other owners

| To | Request |
| --- | --- |
| parent (root `CHANGELOG.md`) | Add: `feat(jmap): JMAP Contacts on the groupware store`, `feat(jmap): JMAP Calendars (draft-35)` |
| parent (`docs/decisions/README.md`) | Add a row for docs/d7-jmapcal/DECISIONS.md (JMAP Contacts and Calendars over the groupware store) |
| D6 (scheduling) | When an applied iTIP message changes an event, call `recordCalendarEventNotification(account, …)` from `@haraka/jmap`'s `calendars/index.ts` (or ask for a service ref); and expose a way for JMAP to send iTIP for `sendSchedulingMessages` (today refused with `noSupportedScheduleMethods`, J7-15) |
| D8 (webmail) | Use `sendSchedulingMessages: false` until J7-15 is lifted; event ids of occurrences are opaque (`X…`); `maxCalendarsPerEvent` and `maxAddressBooksPerCard` are 1 |
