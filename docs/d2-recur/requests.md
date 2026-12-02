# d2-recur requests to other owners

| To | Request | Why |
| --- | --- | --- |
| root `CHANGELOG.md` | add `- feat: expand groupware recurrences and zones` | WP-D2 entry |
| `docs/decisions/README.md` | add a row pointing at docs/d2-recur/DECISIONS.md (R1–R26: own RRULE engine, RFC readings where dateutil differs, THISANDFUTURE, VTIMEZONE evaluation, codec defaults to the expander) | one index of decisions |
| D5 (CalDAV), D7 (JMAP Calendars) | call `recurrenceExpander.expand(event, range, { floatingTimeZone: <calendar time zone>, limit })` for `expand`, `limit-recurrence-set`, free-busy and `expandRecurrences`; map `GW_LIMIT` to CALDAV:max-instances / `cannotCalculateOccurrences`; re-check `exact: false` hits (D12) the same way | the index is only exact inside its window and for non-floating rows |
| s-server | compose the store's `parse` with `groupwareParser` (it now expands by default); pass `recurrenceExpander` as `expander` to the DAV service options (`packages/protocols/dav/src/service.ts`) and the JMAP calendars options (`packages/protocols/jmap/src/calendars/gw.ts`) | `haraka store verify` re-derives the same index; CalDAV expand/free-busy and JMAP `expandRecurrences` use it only when given |
