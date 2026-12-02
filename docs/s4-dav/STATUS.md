# s4-dav STATUS

Branch `s4-dav`. WP-S4 of [docs/s0-share/DESIGN.md](../s0-share/DESIGN.md) §7: sharing over CalDAV/CardDAV. Owns
`packages/protocols/dav` and `docs/s4-dav/**`. Decisions: [DECISIONS.md](DECISIONS.md). Shared-file requests:
[requests.md](requests.md).

## Done

- **Views everywhere (SH14, SH29).** The handler opens every account, the user's own included, through
  `sharing.openGroupware(actor, account)`; privileges of non-owners come from their rights (`sharedPrivileges`);
  other users' homes, collections and objects answer through the view; unknown is a byte-identical 404 (SH5).
- **Mounts (SH30).** Subscribed shared collections appear as `shared-<owner login>-<name>` in the sharee's own home
  (`CS:shared`, `DAV:share-access`, `CS:shared-url`); DELETE of a mount unsubscribes.
- **Sharing (SH31).** POST `DAV:share-resource` (draft-pot-04) and Apple `CS:share` set/remove, instant, presets cut to
  the sharer's rights; `DAV:invite`, `CS:invite`, `DAV:acl` (read-only), `DAV:share-access`, `CS:allowed-sharing-modes`;
  owner privileges gain `read-acl`, `write-acl`, `share`.
- **Per-user data (SH21).** Sharees read the owner's events with their own VALARMs and TRANSP (derived ETag);
  alarm/TRANSP-only PUTs go to `setPerUser` (`s`); content changes keep the owner's alarms. A sharee's calendar
  properties (displayname, colour, order, zone, transp and dead properties, as Apple Calendar sets them) are its own
  (`PerUserCollection.deadProperties`, docs/wp0/changes.md); refused owner-level properties answer 207 per property.
- **Delegation (SH32, SH33).** `/dav/principals/<account>/calendar-proxy-read|write/` as views of the calendar
  templates; PROPPATCH `group-member-set` by the owner; `CS:calendar-proxy-read-for|write-for`, `DAV:group-membership`;
  expand-property REPORT. A delegate's writes schedule as the owner with SENT-BY (template `iw` / `1`), iMIP From the
  owner with Sender the delegate.
- **Free/busy (SH13)** of other users through `GroupwareView.freeBusy` (`0`), `3.8;No authority` without access.
- **Notifications.** CalendarServer's notification collection from ShareEvents (`invite-notification`), and
  `CS:invite-reply` (accept subscribes, decline unsubscribes); principal-match REPORT.
- **CalDAVTester** sharing, proxy and ACL-report suites (`--suite sharing`: calendaruserproxy, aclreports,
  sharing-calendars, -peruser-data, -unshare, -errors): 178 tests, 98 ok, the rest listed with reasons in
  `conformance/dav/expected.json` (CalendarServer's invitation flow and directory fixtures, SH5 404s, per-proxy dead
  properties). The main suites keep their expectations.
- **Finding people.** principal-property-search, principal-search-property-set and calendarserver-principal-search
  over the directory (the user's tenant).
- **Directory book (SH34).** Read-only virtual `directory` address book of the tenant (`store.ini [sharing]
  directory_book`).
- **Matrix suite (the deliverable).** `packages/protocols/dav/test/sharing-matrix.test.ts`: every DAV row of
  `ENFORCEMENT_MATRIX`, all `expandMatrix` cases (owner, grantee, each missing right, none, group, anyone, other
  tenant, revoked), end to end through `createServer` (store + DAV services, the sharing cast's directory) over HTTP:
  21 rows on owner URLs and 14 rows again through the mount. **All 35 row runs pass.**
- Invariants exercised in DAV: 2 (byte-identical 404, `sharing.test.ts`), 4 (alarms never leak, `sharing.test.ts`,
  `per-user.test.ts`), 7 (sharee sync sees the owner's change), 8 (ShareEvent on a DAV share).
- Coverage of `packages/protocols/dav/src` with the package's tests: lines 99.6%, branches 95.4%, functions 97.0%.

## Gaps

- CalDAVTester's other sharing suites (sharing-groups, -invites, -proxies, -sync, -notification-sync, …) are not in
  the run; most test the invitation flow. tsdav has no sharing API; `tsdav.test.ts` covers a shared calendar found as a mount by `fetchCalendars` and written through it.
- **Client-facing gaps (Apple Calendar):**
  - CS:invite / DAV:invite are shown only to holders of `a` (SH42), so a sharee's client cannot list the other sharees.
  - Notifications are written already accepted (`invite-accepted`, SH31): clients show no accept/decline prompt.
- The other CalDAVTester differences in `conformance/dav/expected.json` are deliberate (404 for unknown, SH5) or
  CalendarServer fixtures (groups, resources, locations, preconfigured delegations, `urn:x-uid` hrefs, exact XML
  formatting).
- Mount URL names are fixed (displayname is per-user and renameable).
- Home-wide REPORTs (calendar-query/multiget on the home) read only the user's own collections, not mounts.
- A sharee's own per-user change does not move a sync token its other devices see unless the store moves it.

## Changes outside packages/protocols/dav

- `conformance/dav/server.ts`: builds a `SharingService` (the handler's new `sharing` option) and a principal search.
- `conformance/dav/caldavtester.ts`: `--suite sharing`; `fixed` lists only files the run ran.
- `conformance/dav/expected.json`: the sharing suites' differences; six CardDAV aclreports entries now pass.
- `packages/storage/store/src/sharing/{contract,groupware-view}.ts` and `packages/storage/store/test/sharing-units.test.ts`: per-user
  dead properties (S4-28, docs/wp0/changes.md).
- `packages/kernel/haraka/test/jmap-groupware.test.ts`: its fixture directory gains `principalByAccount` (the sharing service
  finds an account's owner there, as SQL and LDAP directories do).

## Re-run

```sh
node --test packages/protocols/dav/test/sharing-matrix.test.ts          # the DAV matrix, end to end
node --test 'packages/protocols/dav/test/**/*.test.ts' packages/kernel/haraka/test/dav.test.ts packages/kernel/haraka/test/scheduling.test.ts
node --test --experimental-test-coverage '--test-coverage-include=packages/protocols/dav/src/**' 'packages/protocols/dav/test/**/*.test.ts'
node conformance/dav/caldavtester.ts --suite sharing   # CalDAVTester sharing/proxy/ACL suites (Docker)
npm run ci
```
