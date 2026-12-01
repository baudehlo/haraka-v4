# u-webmail: STATUS

Branch `u-webmail`. The webmail rework after Matt's review, following
[docs/ui/fastmail-review.md](../ui/fastmail-review.md) (patterns only). Decisions: [DECISIONS.md](DECISIONS.md).

## Steps

1. Context menus everywhere: **done** (see below).
2. App shell: icon rail, top bar with scoped search, settings/help/account at the right, panels, labelled toolbar.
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

## Tests

- Playwright, fake server (`e2e/menus.spec.ts`, 5 tests): row menu by mouse and on a selection, by Shift+F10 and the
  context-menu key with a submenu and type-ahead, viewport placement, the search box keeps the browser menu, reply
  from the row menu, sender and recipient menus, folder menu (rename, new folder inside, delete, disabled items on
  Inbox), app switcher by keyboard and Open in new tab.
- Playwright, real suite (`e2e/suite/menus.suite.ts`, 2 tests): calendar colour and New event from the calendar menu,
  event Duplicate and Delete (mouse and keyboard); contact Edit, Invite to an event, Delete; address book menu.
- node: `latestMessage` in `test/mail.test.ts`.

## Re-run

```sh
cd /Users/matt/Dev/haraka-v4-u-webmail
npm run e2e -w @haraka/webmail          # fake server
npm run e2e:suite -w @haraka/webmail    # real suite
npm run shots -w @haraka/webmail        # screenshots into docs/u-webmail/shots/
node --test packages/webmail/test/mail.test.ts
```
