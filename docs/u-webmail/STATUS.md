# u-webmail: STATUS

Branch `u-webmail`. The webmail rework after Matt's review, following
[docs/ui/fastmail-review.md](../ui/fastmail-review.md) (patterns only). Decisions: [DECISIONS.md](DECISIONS.md).

## Steps

1. Context menus everywhere: **done** (see below).
2. App shell: **done** (see below).
3. Mail: list full width with a reading-pane toggle, tabs, count, Actions menu, reading in place, cards, compose in
   the main pane.
4. Calendar: week start, working hours, off-hours shading, now label, mini month, event popover.
5. Contacts: three panes, detail card with recent mail and events.
6. Polish.

## Step 1: context menus

- `ui/menu.tsx`: one menu (role `menu`, `menuitem`/`menuitemcheckbox`, separators), placed inside the viewport
  (submenus flip left, menus move up), keyboard (context-menu key, Shift+F10, arrows, Home/End, type-ahead, Enter,
  Space, ArrowRight/Left, Escape, Tab), focus returns to the object.
- Wired to: conversation rows (acts on the selection; right-click on another row selects it), people in a message
  (sender on the message header, each recipient as a button), folders, the app switcher, shared items, calendars
  (colour submenu, show only), events in every view (edit, duplicate, delete), contacts (write to, invite, edit,
  delete), address books.
- New model call: `MailModel.latestMessage(rep)` (reply/forward from the list without opening the thread).
- Fixed: Enter on a focused button in the mail screen did nothing (UW9).

## Step 2: app shell

- `ui/shell.tsx`: the app rail (tabs Mail, Calendar, Contacts; sidebar toggle, remembered), the top bar (the app's
  name as a switcher menu, one search box scoped to the app, keyboard shortcuts, share notices, settings, account
  menu with appearance and sign out); grey page with white panels; labelled toolbar buttons (Archive, Delete, Spam,
  Move to ▾, Flag, Mark read/unread), names visually hidden in a narrow list.
- Calendar search (new): `CalendarModel.search` (the server's text filter); results replace the grid.
- Contacts search moved to the top bar; `/` focuses the search in every app.
- Under 1000 px the rail and sidebar are one drawer behind the Folders button.

## Tests

- Playwright, fake server (`e2e/menus.spec.ts`, 5 tests): row menu by mouse and on a selection, by Shift+F10 and the
  context-menu key with a submenu and type-ahead, viewport placement, the search box keeps the browser menu, reply
  from the row menu, sender and recipient menus, folder menu (rename, new folder inside, delete, disabled items on
  Inbox), app switcher by keyboard and Open in new tab.
- Playwright, real suite (`e2e/suite/menus.suite.ts`, 2 tests): calendar colour and New event from the calendar menu,
  event Duplicate and Delete (mouse and keyboard); contact Edit, Invite to an event, Delete; address book menu.
- Playwright, fake server (`e2e/layout.spec.ts`): rail, scoped search, `/`, the app switcher menu, sidebar toggle
  remembered over a reload, labelled toolbar, appearance from the account menu; sign-out through the account menu
  (`e2e/mail.spec.ts`).
- Playwright, real suite: calendar search, delete from the results' menu, Escape back to the grid.
- node: `latestMessage` in `test/mail.test.ts`; `search` in `test/calendar-model.test.ts`.

## Re-run

```sh
cd /Users/matt/Dev/haraka-v4-u-webmail
npm run e2e -w @haraka/webmail          # fake server
npm run e2e:suite -w @haraka/webmail    # real suite
npm run shots -w @haraka/webmail        # screenshots into docs/u-webmail/shots/
node --test packages/webmail/test/mail.test.ts
```
