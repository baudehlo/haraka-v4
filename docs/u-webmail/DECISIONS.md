# u-webmail: decisions

The webmail rework after Matt's review ([docs/ui/fastmail-review.md](../ui/fastmail-review.md)). Fastmail's patterns
only: our own components, icons (the existing set in `ui/icons.tsx`) and words. Each entry: the decision, why, the
main alternative, how to change it.

## Context menus (step 1)

**UW1. One menu component, one menu on screen.** `ui/menu.tsx`: `MenuHost` is mounted once by the app; objects call
`contextMenu(label, build)` as their `onContextMenu`, and `build` returns the entries (items, `'-'` separators,
submenus via `items`, `checked`, `swatch`, `hint`, `disabled`, `danger`). A small store holds the open menu.
Why: every object gets the same keyboard, focus and placement behaviour from one place, and a builder runs at the
moment of the click, so it reads the current selection and rights. Alternative: a menu component per object, or a
Preact context provider. Change: `menu.tsx` only.

**UW2. Keyboard.** The context-menu key and Shift+F10 open the menu of the focused object; with nothing focused, of
the element marked `data-menu-default` (the cursor row of the list, so `j`/`k` then Shift+F10 works). A window
listener sends a `contextmenu` event to that element, so mouse and keyboard share one handler. Inside a menu: arrows
(wrapping), Home/End, Enter/Space, ArrowRight/ArrowLeft for submenus, Escape (one level), Tab (closes), type-ahead by
first letter. Focus returns to the object when the menu closes. A menu opened by mouse focuses the menu, by keyboard
its first item. A person button in a message opens its menu on click as well. Why: Chrome on macOS sends no
`contextmenu` for Shift+F10, and ARIA's menu pattern expects these keys. Alternative: rely on the browser's keyboard
`contextmenu` (not sent everywhere). Change: `menuKey` and `MenuList.onKeyDown` in `menu.tsx`.

**UW3. Text fields keep the browser menu.** Text-like inputs, textarea, select and contenteditable; checkboxes and
colour inputs do not count. Why: spelling, paste and the like belong to the browser (Fastmail does the same).
Change: `inField` in `menu.tsx`.

**UW4. Selection.** Right-click on a row outside the selection clears it and makes that row the cursor; on a selected
row the menu acts on the whole selection. Every row action goes through `model.targets()`, like the toolbar and the
keys. Alternative: add the row to the selection. Change: the row's `onContextMenu` in `ui/list.tsx`.

**UW5. Only real actions.** Each item runs an action the app already had, or one added properly in this step:
reply/forward from the list without opening the thread (`MailModel.latestMessage`), Open in new tab and Copy link
(the app's hash routes), Find mail from a sender (a `from:` search), Not spam (move to Inbox, shown in Junk), Download
original from the list, New folder inside, Invite to an event (a new event with the person as participant), Duplicate
an event, Show only this calendar / Show all calendars, a colour submenu (our palette), contact Write to / Edit /
Delete / Copy address, Hide a shared folder, calendar or address book (unsubscribe). Left out because the app has no
such feature: Snooze, Forward as attachment, Mute and Notify me, Report phishing, Customize view, Export, event
Download (.ics), contact Groups. Pin and VIPs come with step 3. Change: the builders in `ui/mail-menus.tsx`,
`ui/calendar.tsx`, `ui/calendar-sidebar.tsx`, `ui/contacts.tsx`, `ui/sidebar.tsx`, `ui/sharing.tsx`.

**UW6. Rights.** Items the folder, calendar or address book's `myRights` forbid are hidden (`mayRemoveItems`,
`maySetSeen`, `maySetKeywords`, `mayWriteAll`, `mayWrite`, `mayShare`). Rename and Delete of a folder with a role
(Inbox, Sent, …) stay in the menu, disabled, as the sidebar never allowed them. Why: the menu should show where a
command lives even when it is unavailable here; sharing must not offer what the owner did not grant. Change:
`folderMenu` in `ui/mail-menus.tsx`.

**UW7. Address books stand in for contact groups.** The contacts model has no groups (RFC 9610 group cards are not
read yet); the address book list gets the group menu (Show, Rename, Share, Delete). Change: when groups arrive, give
them the same builder.

**UW8. Menus close on a wheel outside them, not on scroll.** The list scrolls by itself to keep the row the menu is
for in view; that scroll must not close the menu. Alternative: close on any scroll after a delay.

**UW9. Enter and Space on a focused button press it.** The mail key handler ran `open` for Enter and cancelled the
button's click, so Enter on a focused button in the mail screen did nothing. Buttons and links now keep these keys.
Change: the guard at the top of the key handler in `ui/app.tsx`.

**UW10. Share dialog and new event from anywhere.** `openShare(target)` (`ui/sharing.tsx`) and `newEventFor(ctx, …)`
(`ui/calendar.tsx`) hold one pending request in a small store that a host renders. Why: a menu item is gone by the
time its dialog shows, and the calendar screen owns the event dialog. Alternative: state lifted into `App`.

## App shell (step 2)

**UW11. Rail, top bar, panels.** `ui/shell.tsx`: an icon rail at the left (the apps, a sidebar toggle at the bottom,
the app's icon at the top), a top bar over the sidebar and content (the app's name as a switcher menu, search in the
middle, then keyboard shortcuts, share notices, settings and an account button). The page is grey (`--page`); the
list, reader, calendar, contacts and settings are white rounded panels. Toolbar buttons carry their names (the names
become visually hidden, still announced, under 1000 px). Why: Fastmail's layout pattern; labelled buttons need no
guessing. Alternative: keep the app tabs in the sidebar. Change: `shell.tsx` and the layout block at the top of
`styles.css`.

**UW12. The rail keeps tab semantics.** The apps are `role="tab"` buttons with `aria-selected`, as the old app tabs
were, so screen readers and tests keep their names. Alternative: links with `aria-current`.

**UW13. Account menu.** Sign out, settings, keyboard shortcuts and appearance (system, light, dark) moved into the
account button's menu. Why: one place for the user's own things; the top bar keeps three icons. Change: `TopBar` in
`shell.tsx`.

**UW14. Search per app.** One box, scoped to the app on screen: "Search mail" (as before), "Search contacts" (moved
from the contacts list; the server's text filter), "Search calendar" (new: `CalendarModel.search`, the server's
`CalendarEvent/query` text filter; matching events replace the grid, earliest first, a repeating event once). `/`
focuses it in every app. Escape clears it in calendar and contacts. Alternative: a search box in each screen.

**UW15. The sidebar toggle is remembered** in `localStorage` (`webmail.sidebar`), written only when the user hides
the sidebar, like the theme. Under 1000 px the rail and sidebar become one drawer behind the Folders button.

## Mail (step 3)

**UW16. The list is full width; the reading pane is an option.** A conversation opens in place of the list, with Back,
the actions and "n of N" (↑/↓, also `j`/`k`) above it; Escape or `u` goes back. The toggle (list header, and the
Actions menu) is remembered in `localStorage` (`webmail.pane`), written only when turned on. Opening a conversation
in place moves focus to it. Why: Fastmail's default; a wide list shows more of each row. Alternative: keep the
three-pane split as the default (one switch: `readingPane()` in `ui/theme.ts`).

**UW17. Tabs: All, Unread, Flagged, VIPs.** The server has no pinned keyword, so the third tab is Flagged (`$flagged`,
RFC 8621 §4.1.1; Fastmail's "pin" is the same flag). The tab is ANDed with the folder or search filter
(`MailModel.setOptions`). VIPs: a contact is a VIP when its card has the JSContact keyword `VIP` (RFC 9553 `keywords`,
vCard CATEGORIES:VIP, so CardDAV clients see it); "Add to VIPs" is in the contact's menu; the VIPs tab lists mail
from the VIPs' addresses. Tabs are per session, not stored. Alternative: a VIP address book or group.

**UW18. Actions menu: sort, grouping, undo.** Sort by newest, oldest, sender, subject or size (RFC 8621 §4.4.2
properties the server lists in `emailQuerySortOptions`); "Group into conversations" switches `collapseThreads`, and
with it off every action applies to the message rows alone; Undo is the same `z` undo, disabled when there is
nothing to undo. Redo and "Customize view" are left out (no redo stack, no view settings).

**UW19. The count pill** shows the rows in view, "1–33 of 1,444", in the list's corner.

**UW20. Message cards.** Each message is a card: avatar, sender (with the people menu), the date with its age, flag
toggle, Reply (Edit draft for a draft), Actions ▾ (reply all, forward, mark unread, flag, add to contacts, download
original), "to …" with Details (from, to, cc, bcc, date, size) and the message's folders as chips. Private memos and
"pin" per message are not offered (no server support). Print and "full width" are left out.

**UW21. Split Send button.** Send, with the send-later choices behind its arrow (shown only when the server holds
messages, `maxDelayedSend`). Compose opens in the main pane (in place of the list).

## Calendar (step 4)

**UW22. Week start.** The locale's first day (`Intl.Locale` week info: Monday in en-GB, Sunday in en-US), unless
the user picks one in the calendar's Options menu (Monday, Sunday, Saturday, or the region's default), kept in
`localStorage` (`webmail.weekStart`). Matt saw Sunday because the browser's language decides; the choice fixes
that. Weekend columns follow the locale's weekend. Change: `firstDayOfWeek`/`weekendDays` in `ui/theme.ts`.

**UW23. Working hours 9:00–17:00, fixed.** The day and week views open scrolled to 8:00; hours outside 9–17 and the
weekend are shaded. Why: no server or settings field holds working hours yet. Change: `WORK_START`/`WORK_END` in
`ui/calendar.tsx`; a setting can feed them later.

**UW24. Now and zone labels.** Today's column has the red now line with a dot; the hours gutter shows the current time
at that line; the head of the time column shows the zone's short name (the full IANA name on hover).

**UW25. Mini month and New event in the sidebar.** A month above the calendars list (‹ ›, today filled, the days the
view shows marked; a click shows that day in the same view). "New event" moved from the toolbar to the top of the
sidebar, like Compose. The toolbar reads: title, Day/Week/Month/Agenda, Options, ‹ Today ›. Fastmail's "3 days" view
is not added.

**UW26. Event popover.** A click (or Enter) on an event shows its details beside it (calendar, title, when with
length, location, repeats, replies) with Edit (Open when read-only) and Delete; Escape or a click elsewhere closes it
and focus returns to the event. The event's context menu still offers Edit directly. Alternative: open the editor on
click as before (one line in `CalendarScreen`: `onOpen={show}` → `open`).

**UW27. New event in another account's calendars** is in the Options menu (and `c`), shown only when the owner
allows writing; the sidebar button is for the user's own calendars.

## Contacts (step 5)

**UW28. Three panes.** The sidebar holds the groups (All contacts, VIPs, then the address books), the list has letter
headers (by the sort key: surname, else the name), and the detail card has a large avatar, a VIP toggle, Write,
Invite (a new event with them), Call (a `tel:` link) and Edit/Delete, the details, then "Recent mail" (the latest five
conversations from, to or cc them, with "Find all conversations") and "Upcoming events" (the next five within 90
days with them as a participant). Fastmail's "Recent" group, Message (SMS) and "Autosaved"/"No group" are left out:
no recent-contacts store, no SMS, and the contacts model has no groups (UW7).

**UW29. VIP view client-side.** RFC 9610 has no keyword filter for ContactCard/query, so the VIPs view filters the
loaded cards; `vipAddresses()` reads every card's emails and keywords for the mail tab.

**UW30. Upcoming events per address.** The server expands repeating events only for one condition with `after`
and `before`, so `upcomingWith` runs one query per address (`participant` condition) and merges them.

## Polish (step 6)

**UW31. Empty states** carry an icon and one plain sentence (the list per tab or search, the reading pane, the
contacts list and card pane). **Rows** show a reply arrow for answered mail. **A "Find a folder" box** filters the
folder list once there are more than eight folders (a short list needs none). Weekend and off-hours shading is a
little stronger so it shows in dark mode. The drawer does not slide for users who ask for reduced motion.
