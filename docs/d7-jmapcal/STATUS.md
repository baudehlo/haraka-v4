# d7-jmapcal STATUS

Branch `d7-jmapcal`. Owns `packages/jmap/src/calendars/**`, `packages/jmap/src/contacts.ts`, their tests and this
directory; the groupware wiring in `packages/jmap/src/{server,service,config,errors}.ts` and `push/hub.ts`, and
`packages/haraka/test/jmap-groupware.test.ts`.

## Done

- JMAP Contacts (RFC 9610) on the groupware store: AddressBook ⇄ collection, ContactCard ⇄ vCard 4.0 object,
  `/changes` from the store token, query/queryChanges, move between books, CardDAV writes visible, D29 migration of
  metadata cards (idempotent), autosaved recipients (J30). MERGE READY 317b4f3.
- JMAP Calendars (draft-35) behind `jmap.ini [calendars] enabled` (default on): Calendar get/changes/set,
  CalendarEvent get/changes/set/copy/query/queryChanges/parse, ParticipantIdentity get/changes/set,
  CalendarEventNotification get/changes/set/query/queryChanges. Events are iCalendar in the store (CalDAV reads them);
  occurrences by instance id (update → override, destroy → exclusion), `utcStart`/`utcEnd`, reduceParticipants,
  recurrenceOverridesBefore/After.
- Recurrence through D2's expander: `expandRecurrences`, time ranges over series, instance ids, RDATE vs override on
  write (d1-codec C16), `GW_LIMIT` → `cannotCalculateOccurrences` (J7-21).
- Oracles: draft-35 §8 Figures 7–21 and §5.9.1 Figures 1–6 as tests (`test/calendars/calendars.test.ts`).
- Push: AddressBook, ContactCard, Calendar, CalendarEvent states from the store's `gw:<account>` beacons; CalendarAlert on EventSource.

## Numbers

- `packages/jmap`: 299 tests; coverage lines 99.45, branches 95.29, functions 96.49 (package-scoped run).

## Gaps

- `sendSchedulingMessages` with other participants is refused (J7-15) until D6's iTIP sending is wired.
- CalendarAlert push goes to EventSource only (J7-26): not to Web Push or WebSocket, and calendar default alerts (`useDefaultAlerts`) do not fire.
- `Principal/getAvailability` not offered (J7-24).
- `/changes` reports a resource holding several stand-alone instances by its object id only; VTODO resources show up
  in CalendarEvent/changes as ids `/get` does not find.
- JMAP-TestSuite calendar/contacts files: none found on this machine.
- CalendarEventNotifications are only created through `recordCalendarEventNotification` (D6).

## Re-run

```sh
node --test packages/jmap/test/contacts.test.ts packages/jmap/test/contacts-store.test.ts packages/jmap/test/calendars/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/jmap/src/**' packages/jmap/test/*.test.ts packages/jmap/test/calendars/*.test.ts packages/jmap/test/push/*.test.ts
node --test packages/haraka/test/jmap-groupware.test.ts
npm run ci
```
