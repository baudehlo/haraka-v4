# Webmail UI review against Fastmail (2026-11-30)

Matt's verdict on our webmail: "not great". The thing that stood out to him: Fastmail overrides right-click almost
everywhere, so the menu always makes sense for what you clicked; ours shows the browser's menu. This review walks
Fastmail's web app (Matt's account, patterns only: no code, assets or copy) and our webmail side by side. Fastmail's
screenshots are not kept (private mail); describe patterns only.

## 1. Context menus (the main ask)

Fastmail shows its own menu on every object; only text fields keep the browser menu. Observed menus:

- **message row:** Open in new window, Copy link, Find all conversations with Google, Reply, Reply to all, Forward, Forward as attachment, Archive, Delete, Snooze, Move to, Mark unread, Pin, Notify me of replies, Mute replies, Report spam, Report phishing
- **folder:** Open in new tab, Copy link, Create folder…, Rename… [disabled], Color, Show in sidebar, Advanced settings…, Delete [disabled]
- **list filter tab:** (no custom menu)
- **search box:** (no custom menu)
- **app switcher:** Open in new tab, Customize…
- **sender name (message header):** Compose, Invite, Search mail, Copy email address, Copy name and email address, Add to contacts
- **recipient line:** Compose, Invite, Search mail, Copy email address, Copy name and email address, Add to contacts
- **subject heading:** (no custom menu)
- **message Actions button:** Undo [disabled], Redo [disabled], Customize view…
- **message header Actions:** Undo [disabled], Redo [disabled], Customize view…
- **calendar event:** Edit, Duplicate, Download, Delete
- **calendar in sidebar:** New event, Show only this calendar, Show all calendars, Color, Rename…, Settings…
- **empty day cell (month):** (no custom menu)
- **contact row:** Open contact in new tab, Copy link, Edit, Groups, Add to VIPs, Delete
- **contact group:** Open in new tab, Copy link, Export…, Rename…, Delete
- **App switcher (Mail/Contacts/Calendar):** Open in new tab, Customize…
- Text inputs (search box, compose fields): browser menu (keep it).
- Right-click on a message row selects that row (or acts on the current selection when the row is part of it).

Ours: no custom menu anywhere.

## 2. Layout and chrome

| Fastmail | Ours |
|---|---|
| Narrow left icon rail for apps (Mail, Contacts, Calendar, …); collapse-sidebar control at the bottom | App tabs as a row at the top of the folder sidebar |
| Top bar: app name with a dropdown ("Mail ▾"), centred search scoped by app ("Search mail", "Search calendar", "Search contacts"), right: settings gear, help, account avatar | "Haraka v4" text, search box with the query syntax as placeholder, unlabeled icons (help, theme, sign-out) |
| Grey page background with white rounded panels; generous spacing; 13–14 px body text | Flat, dense, small text |
| Labelled toolbar buttons (Archive, Delete, Snooze, Move to ▾, More ▾) | Icon-only toolbar with no labels |

## 3. Mail

- **List:** full width by default (reading pane is an option, toggled top right). Row: avatar, sender (thread count
  badge, reply arrow), subject in bold with a one-line preview under it, attachment clip, date right-aligned. Tabs above
  the list: All mail, Unread, Pinned, VIPs; a select-all checkbox; an "Actions" (…) menu: Group, Sort, Undo, Redo,
  Customize view…; a floating "1–33 of 1444" count. Ours: forced three-pane split with a narrow list and an empty
  "Select a conversation" pane; no tabs; no counts.
- **Reading:** opens in place of the list; toolbar with Back, labelled actions, and "↑ 1 of 1444 ↓" navigation;
  subject as the page heading with Print / Full width / Open in new window; each message is a card: avatar, sender name
  and address, "to …" with a details toggle, time with relative age, the mailbox as a chip, private memo, pin, mark
  unread, Reply, Actions ▾; Reply / Forward at the bottom. Escape returns to the list.
- **Compose:** opens in the main pane (pop-out button available); split Send button (send later), Attach ▾, formatting
  toggle, More ▾, Save draft, close; From with an identity dropdown; To with Cc / Bcc links at the right; Subject; a
  formatting toolbar. Closing an empty draft discards it silently.
- **Sidebar:** split Compose button; folders with icons and right-aligned unread counts; a "Find" box to filter folders;
  storage use at the bottom.

## 4. Calendar

- Left: "New event" split button, a mini month with the current week highlighted, the calendars list with colour
  checkboxes.
- Top: month/week title, a segmented view switcher (Day, 3 days, Week, Month) with an options (…) menu, Today with
  arrows at the right. Keyboard: `w` switches to week (and day/month keys likewise).
- Week view: weeks start Monday (locale), opens scrolled to working hours, shades non-working hours, shows a "now" line
  with the time label, the time zone at the top of the time column. Event blocks show title, time and location.
- Clicking an event opens a popover (calendar name, title, date and time with duration, location; Edit ▾ / Delete).
- Ours: week starts Sunday, the grid starts at midnight (wasted screen), short event chips, no mini month, no popover
  details.

## 5. Contacts

Three panes: groups (All contacts, VIPs, Recent, then groups such as Autosaved, No group), an alphabetical list with
letter headers, and a detail card: large avatar, name, action buttons (Call, Message, Compose, Invite), contact
details, recent Mail with this person (and "Find all conversations"), upcoming Events.

## 6. What to build (in order)

1. A context-menu system used everywhere (rows, folders, calendars, events, contacts, groups, senders/recipients in a
   message, the app switcher), keyboard-accessible (Shift+F10 / the context-menu key), with submenus (Move to, Snooze,
   Colour), acting on the selection.
2. The app shell: icon rail, top bar with scoped search, settings/help/account on the right, grey background with
   panels, labelled toolbar buttons.
3. Mail list and reading view as above (list full width by default, reading in place, pane toggle; tabs, counts, Actions
   menu with sort/group), message cards, compose in the main pane.
4. Calendar: Monday start by locale, scroll to working hours, shaded off-hours, now-line label, mini month, event
   popover.
5. Contacts: three panes with the detail card and recent mail/events.
6. Visual polish: spacing, type scale, hover states, empty states.
