# s3-jmap STATUS

Branch `s3-jmap`. WP-S3 of [docs/s0-share/DESIGN.md](../s0-share/DESIGN.md) §7: sharing over JMAP and MCP.
Decisions: [DECISIONS.md](DECISIONS.md).

## Done

- **Every account through the views** (SH14): the JMAP server opens each (user, account) through
  `SharingService.openMail`/`openGroupware`; the user's own account too. Without a `sharing` option a mail-only
  server makes a standalone one (S3-27); `jmapServiceFactory` takes `sharingServiceRef` and the directory.
- **Session** (SH24/SH25): own account plus subscribed shared accounts, `isPersonal: false`, `isReadOnly`,
  per-account capabilities (no vacation/Sieve/MDN for others), `principals`, `principals:owner`, `mail:share`,
  Delegation; state moves with access changes; unsubscribed shares resolve and show in Principal/get `accounts`.
- **RFC 9670**: Principal/get, /query (filters, operators, sort name/email), /changes and /queryChanges
  (`cannotCalculateChanges`), /set (forbidden); `anyone` as "Everyone"; other tenants answer `notFound`.
  Principal/getAvailability from `GroupwareView.freeBusy`. ShareNotification/get, /changes, /query, /queryChanges,
  /set (destroy) over `shareEvents`/`dismissShareEvents`.
- **shareWith / myRights / mayShare** on Mailbox, Calendar, AddressBook (create and update; whole map, entry or
  right patches; owner refused; normalised value returned). maySubmit = `p` (SH41).
- **Delegation/get|set** (SH27) over account shares and send rights.
- **Send rights** (SH12/SH35): Identity in another's account (derived, with a send right), EmailSubmission checks
  `sendAs` per From, `on-behalf` writes `Sender:`; own-account send-as.
- **Rights in methods**: Email keywords (`s`/`w` on every mailbox), mailboxIds (`i`/`te`), destroy (`te`), import,
  copy across accounts; CalendarEvent mayWriteAll / mayWriteOwn / mayRSVP; per-user event properties and alerts
  (SH21); per-user calendar colours and subscriptions; ContactCard mayWrite.
- **Scheduling for the owner** (SH33): in another's calendar a change schedules as the owner with the user as
  SENT-BY, needing the owner's calendar template `iw` (invite, cancel) or `1` (reply); events a delegate creates are
  organized by the owner.
- **Push** (SH17): EventSource, WebSocket and Web Push cover the session accounts through the user's views and follow
  `watchAccess`; CalendarAlerts fire for the own account and for subscribed shared calendars (the user's own alerts
  on its visible calendars, SH21).
- **Company directory** (SH34): a read-only `directory` address book in the user's own account (`store.ini [sharing]
  directory_book`): the tenant's individuals, shared accounts and groups (with members), as CardDAV serves it; writes
  are `forbidden`; address lookups see it, so Autosaved skips colleagues; MCP `contacts_search` finds them.
- **MCP** (SH28): `account` argument on mail, calendar and contacts tools; `mail_list_accounts`; send-as through
  submission.
- **Matrix**: `packages/protocols/jmap/test/sharing-matrix.test.ts` runs all 37 `jmap` rows (every `expandMatrix` case),
  `packages/protocols/mcp/test/sharing-matrix.test.ts` the 2 `mcp` rows, over HTTP against `createServer`: all green.
- **Invariants** (DESIGN §6) covered in `packages/protocols/jmap/test/sharing-api.test.ts`: 1 (owner in shareWith refused),
  2 (other tenants' principals `notFound`), 4 (per-user \Seen, alerts, colours), 7 (push of shared changes), 8
  (ShareNotification on grant and revocation, none for groups).

## Gaps

- Per-user event properties per occurrence (`PerUserEvent.overrides`) are not read or written through JMAP.
- Principal/getAvailability never shows event details (`showDetails`).
- The directory book's changes are not in AddressBook/ContactCard `/changes` (the directory keeps no change log);
  get and query always see the current directory (read at most once a minute per account).
- Delegation has no /changes and does not expose the seen mode (`AccountSharingSettings`); admins use the admin API.

## Re-run

```sh
node --test packages/protocols/jmap/test/sharing-matrix.test.ts packages/protocols/mcp/test/sharing-matrix.test.ts
node --test packages/protocols/jmap/test/sharing-api.test.ts
node --test 'packages/protocols/jmap/test/**/*.test.ts' 'packages/protocols/mcp/test/*.test.ts'
npm run ci
```
