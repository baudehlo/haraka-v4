# u-webmail: STATUS

Branch `u-webmail`. The webmail rework after Matt's review, following
[docs/ui/fastmail-review.md](../ui/fastmail-review.md) (patterns only). Decisions: [DECISIONS.md](DECISIONS.md).

## Steps

1. Context menus everywhere: **done** (see below).
2. App shell: **done** (see below).
3. Mail: **done** (see below).
4. Calendar: **done** (see below).
5. Contacts: **done** (see below).
6. Polish: **done**: empty states with icons, answered arrow on rows, folder filter, dark-mode shading, reduced
   motion; checked in light, dark and at 390 px (shots `step6-*`).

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

## Step 3: mail

- The list is full width; a conversation opens in its place (Back, actions, "n of N" with ↑/↓, Escape back); the
  reading pane is a remembered option (list header button, Actions menu).
- List header: select all, tabs All / Unread / Flagged / VIPs (no pinned keyword on the server, so Flagged), the
  Actions menu (sort: newest, oldest, sender, subject, largest; group into conversations; undo; select all; reading
  pane), a "1–12 of 34" pill.
- VIPs: the JSContact keyword `VIP` (`ContactsModel.setVip`, `vipAddresses`), "Add to VIPs" in the contact menu, a
  star on VIP rows.
- Message cards: sender with age, flag toggle, Reply / Edit draft, Actions ▾, recipients with Details, folder chips.
- Compose in the main pane with a split Send button (send later behind the arrow).
- Model: `MailModel.setOptions` (tab, sort, grouping; actions follow the grouping), `canUndo`.

## Tests

Totals at the end of step 6: Playwright fake server 35, real suite 33, webmail node tests 215+; `npm run ci` green.


- Playwright, fake server (`e2e/menus.spec.ts`): row menu by mouse and on a selection, by Shift+F10 and the
  context-menu key with a submenu and type-ahead, viewport placement, the search box keeps the browser menu, reply
  from the row menu, sender and recipient menus, folder menu (rename, new folder inside, delete, disabled items on
  Inbox), app switcher by keyboard and Open in new tab.
- Playwright, real suite (`e2e/suite/menus.suite.ts`, 2 tests): calendar colour and New event from the calendar menu,
  event Duplicate and Delete (mouse and keyboard); contact Edit, Invite to an event, Delete; address book menu.
- Playwright, fake server (`e2e/layout.spec.ts`): rail, scoped search, `/`, the app switcher menu, sidebar toggle
  remembered over a reload, labelled toolbar, appearance from the account menu; sign-out through the account menu
  (`e2e/mail.spec.ts`).
- Playwright, real suite: calendar search, delete from the results' menu, Escape back to the grid.
- Playwright, fake server (`e2e/mail.spec.ts`): list full width, n of N, card details and chip, reading pane
  remembered; tabs, sort, grouping, undo from the Actions menu.
- Playwright, real suite: VIPs from the contact menu to the VIPs tab.
- Playwright, real suite (`e2e/suite/calview.suite.ts`): Monday start, shading, scroll to working hours, zone and
  now labels, week start choice; mini month and view keys; the popover (details, focus, Edit, Delete).
- Playwright, real suite (`e2e/suite/people.suite.ts`): letters, VIP toggle and group, recent mail to the thread,
  Invite to an upcoming event shown on the card and opening the calendar day.
- node: `recentWith`, `upcomingWith`, the VIPs view.
- node: list options and `canUndo` in `test/mail.test.ts`; VIPs in `test/contacts-model.test.ts`; `relativeAge`.
- node: `latestMessage` in `test/mail.test.ts`; `search` in `test/calendar-model.test.ts`.

## Step 4: calendar

- Week start by locale (Monday in en-GB) or the Options menu's choice (`CalendarModel.setFirstDay`); weekend columns
  by locale.
- Day and week views open at 8:00; hours outside 9–17 and weekends shaded; the zone's short name over the time
  column; the now line with a dot and its time in the gutter.
- Sidebar: New event (moved from the toolbar) and a mini month (‹ ›, today, the days in view; a click shows that
  day). Toolbar: title, views, Options, ‹ Today ›.
- Event popover on click or Enter: calendar, title, when with length, location, repeats, replies; Edit/Open, Delete;
  Escape returns focus to the event.

## Step 5: contacts

- Groups in the sidebar (All contacts, VIPs, address books); letter headers in the list; the card: large avatar, VIP
  toggle, Write, Invite, Call, Edit, Delete; details; Recent mail (5, with Find all conversations) and Upcoming events
  (5 within 90 days), each a link.
- Model: `MailModel.recentWith`, `CalendarModel.upcomingWith`, `ContactsModel.show({ vip })`.

## Fixed: the keyboard e2e flake

`u` right after `j` in the reading view could leave the conversation open. The address sync (keeps `#…/thread/<id>`
in step when `j`/`k` move the open conversation) was a Preact effect, which runs after paint; when it ran after the
`u` key it wrote the old conversation back over the navigation, and the hashchange then reopened it. It now runs
inside the store change (`ui/app.tsx`), and only when the open conversation, the view or the status changes. A second
race of the same shape: `moveCursor` decided to open the next thread from the state before its await, so a thread
closed meanwhile reopened (`src/state/mail.ts`). Tests: `e2e/mail.spec.ts` "u right after j" (frames stubbed so
effects run on Preact's 100 ms fallback; failed 1 of 3 on the old code, passes 10 of 10 with the keyboard test),
the node `moveCursor` test (fails on the old code).

A third race of the same family: the menu's key and click listeners were registered in an effect, so an Escape
right after a right-click reached the app instead of the menu and left it open (one full-run failure). They are now
registered in a layout effect, before the next event. Test: `e2e/menus.spec.ts` "Escape right after a right-click"
(fails 3 of 3 on the old code with frames stubbed).

## Re-run

```sh
cd /Users/matt/Dev/haraka-v4-u-webmail
npm run e2e -w @haraka/webmail          # fake server
npm run e2e:suite -w @haraka/webmail    # real suite
npm run shots -w @haraka/webmail        # screenshots into docs/u-webmail/shots/
node --test packages/services/webmail/test/mail.test.ts
```
