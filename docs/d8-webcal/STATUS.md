# d8-webcal STATUS

Branch `d8-webcal`. Owns `packages/services/webmail/**` (calendar and contacts screens, their JMAP client code) and this
directory.

## Done

- Calendar (draft-ietf-jmap-calendars-35), shown when the session has `urn:ietf:params:jmap:calendars`:
  - Mail / Calendar / Contacts switch in the sidebar; calendars list with show/hide, colour, rename, new, delete.
  - Day, week, month and agenda views (`#/calendar/<view>/<date>`), keyboard shortcuts (W11), occurrences from the
    server's `expandRecurrences` (W2), placed in the browser's zone.
  - Event dialog: title, calendar, all day, start/end with time zone (or floating), location, description, repeat
    presets and a custom rule with an end, alerts, participants as a plain list.
  - Drag to move and resize in day/week (15-minute snap); "this event / this and following / all events" for series
    (W3–W6), deletes with the same choice.
  - Live updates from push (Calendar, CalendarEvent); CalendarAlert notifications (W9).
- Contacts (RFC 9610), shown when the session has `urn:ietf:params:jmap:contacts` (`#/contacts/<card>`):
  - Address books (all, one, new, rename, delete); list sorted by name with server search; card view (write to an
    address, call a number); editor (W16) with photo upload (W17); create and delete; `c` new, `/` search.
  - "Add to contacts" on a message (W18); compose autocomplete reads the same cards.
- Settings → Connected apps (W20): OAuth/MCP clients with their access in plain words, last use, Disconnect.
- Scheduling (D6): invitations and updates sent from the event dialog (W10); Yes / Maybe / No in the event dialog and
  on the invitation card (W21); the card marks Updated, outdated and Cancelled invitations (W22); participants' replies
  shown in the dialog.
- Invitation card in the mail view (W19).

## Numbers

- `packages/services/webmail` node tests: all pass; coverage lines 99.8, branches 96.3, functions 96.8 (full run).
- `e2e/suite/scheduling.suite.ts`: alice invites bob (both local), bob answers Yes in his calendar, alice sees Accepted.
- `e2e/suite/apps.suite.ts`: Connected apps (a grant made through the real OAuth flow, listed and disconnected).
- `e2e/suite/contacts.suite.ts`: 4 Playwright tests (contact CRUD with photo, search, autocomplete, add a sender,
  address books, invitation cards: answer, update, cancellation).
- `e2e/suite/calendar.suite.ts`: 4 Playwright tests against the real suite (create a weekly event, week/month/agenda
  and keys, drag one occurrence, resize all, split "this and following", delete one/all, hide a calendar).

## Gaps

- No contact groups (JSContact `kind: group`), no merge of duplicates, no vCard import/export in the UI.
- No undo for calendar changes (mail actions have one).
- No event search; no mini-month in the sidebar; no drag to create (click creates at the slot).
- Display zone is the browser's (W1); no setting.
- Replies are for the whole series; no per-occurrence replies, no counter-proposals, no CalendarEventNotification list.

## Re-run

```sh
node --test packages/services/webmail/test/cal.test.ts packages/services/webmail/test/calendar-model.test.ts packages/services/webmail/test/contacts-model.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/services/webmail/src/**' 'packages/services/webmail/test/**/*.test.ts'
cd packages/services/webmail && node src/build.ts && npx playwright test -c e2e/suite/playwright.config.ts
npm run ci
```
