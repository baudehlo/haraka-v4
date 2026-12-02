# s5-ui STATUS

Branch `s5-ui`. WP-S5 of [docs/s0-share/DESIGN.md](../s0-share/DESIGN.md) §7. Decisions: [DECISIONS.md](DECISIONS.md).
Shared-file requests: [requests.md](requests.md).

## Admin UI: done

- Account page of every account with a store account: a card to give people and groups (or everyone in the tenant)
  access with a level per kind (mail, calendars, contacts) and a send right (as / on behalf), change and remove it;
  the read/unread (seen) mode. Shared accounts call it "Who can use this mailbox", people "Delegation".
- Shared accounts are created without a password (SH9); their page has no password cards.
- Groups: LDAP groups are read-only. Refusals from the server are shown in plain words.
- Store fixes (with rows in docs/wp0/changes.md): admins in scope create a missing account when they manage it (a new
  shared account has none until then); operators resolve grantees in any tenant.
- `@haraka/core/rights` subpath export for the browser bundles.

Tests: `packages/services/admin-ui/test/sharing.test.ts` (models, and the client against the real server: a new shared
account in a tenant, a group by address, seen mode, refusals, a user's own delegation), `test/rights-bundle.test.ts`,
`e2e/sharing.spec.ts` (shared mailbox and delegation in the browser), `conformance/sharing/invariants-kit.ts` (the two
store fixes, memory/SQLite/Postgres).

## Webmail: done

- Sidebar: "Shared with me" (mail), "Shared calendars", "Shared address books", one group per owner (person or
  shared account); subscribed objects listed, "Manage <owner>" shows all with Show checkboxes.
- Another account's folder, calendar or address book opens in the usual screens (`#/account/<id>/…`); actions the
  user may not take are hidden (myRights).
- Share dialog on own folders, calendars and address books (`mayShare`): people and groups from Principal/query,
  plain-word levels, change and remove.
- Share notifications: a bell with the count; "Show it" subscribes and opens; Dismiss.
- Settings > Delegation: add, change, remove a delegate (Mail, Calendars, Contacts levels; send as / on behalf).
- From picker: addresses of accounts with a send right ("(shared)"); on-behalf gets Sender from the server.
- The company directory address book (SH34): read-only, searchable, left out of "All contacts".
- Store fixes found on the way (rows in docs/wp0/changes.md): a grant creates a never-used grantee's account before
  its ShareEvent; a collection's ShareEvent carries its display name.

Tests: `packages/services/webmail/test/sharing.test.ts` (levels; SharingModel, MailModel and ContactsModel against the real
suite: folder and calendar shares, notifications, subscribe, delegation with send on behalf delivered with Sender,
support@ through a group, the directory book), `e2e/suite/sharing.suite.ts` (Playwright on the real suite: alice
shares a folder and a calendar read-only with bob, bob sees them and cannot change them; delegation and send on
behalf; support@ used by both; the directory).

## Gaps

- Shared calendars show one owner at a time (U9), not overlaid on the user's week.
- Keyboard mail shortcuts are off in another account's folders (they would act on the user's own model).
- The From picker does not say whether an address is "as" or "on behalf" (JMAP does not expose the mode).
- No UI for the account's seen mode in the webmail (admins set it in the admin UI; Delegation does not carry it).
- Groups are not managed in the webmail (directory admin only).

## Re-run

```sh
node --test packages/services/admin-ui/test/sharing.test.ts packages/services/admin-ui/test/rights-bundle.test.ts \
  packages/storage/store/test/sharing-memory.test.ts packages/services/webmail/test/sharing.test.ts
npm run e2e -w @haraka/admin-ui
npm run e2e:suite -w @haraka/webmail   # sharing.suite.ts among them
npm run ci
```
