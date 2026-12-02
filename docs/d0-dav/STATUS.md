# d0-dav STATUS

Branch `d0-dav`. Owns `packages/storage/groupware` (`@haraka/groupware`), `packages/protocols/dav` (`@haraka/dav`), and the groupware
table types in `packages/storage/store/src/core/groupware-tables.ts`. Docs: [README.md](README.md),
[DECISIONS.md](DECISIONS.md), [decisions-needed.md](decisions-needed.md), [requests.md](requests.md).

## Done (WP-D0, the interface freeze)

- `GroupwareStore` / `GroupwareService` (09 §4): collections, put/get/getById/delete/move with ETags, If-Match /
  If-None-Match / If-Schedule-Tag-Match, query (text, UID, component, e-mail, time range, alarms), `changesSince`
  with tombstones and expiry, `token`, `watch`; `GroupwareError` codes with their DAV/JMAP mapping,
  `UidConflictError`; `groupwareServiceRef`.
- Parsed-object schemas: jCal/jCard parse tree; JSCalendar 2.0 (jscalendarbis-24) with the `iCalendar` conversion
  property; JSContact 2.0 with the RFC 9555 vCard properties; `CalendarIndex`/`CardIndex` (UID, component, instance
  spans with FBTYPE, recurrence summary, alarms, organizer/attendees, text); codec, parser and expander interfaces.
- iTIP/iMIP: `ItipMessage`, outbound and inbound shapes with per-recipient schedule status, `ImipService` +
  `imipServiceRef`, `ImipHooks` (`imip_send`, `imip_sent`, `imip_receive`, `imip_received`).
- JMAP Calendars (draft-ietf-jmap-calendars-35, fetched 2026-11-30): capabilities, method table, every object type,
  extra method arguments, filters, sorts, errors.
- `@haraka/dav`: URL layout with `parseDavPath`/`davHref`, sync-token URIs, privilege sets
  (`currentUserPrivileges`, `supportedPrivileges`), DAV header, `dav.ini` shape, the RFC 6764 well-known redirect
  mounts, `DavServiceFactory`/`DavServiceOptions`.
- Store: `GroupwareTables` and row types (docs/wp0/changes.md row).
- Tests: `packages/storage/groupware/test`, `packages/protocols/dav/test` (100% lines/branches/functions); type tests
  `test/types/groupware.types.ts` (draft and RFC examples compile; typos, bad enums, missing members and a forbidden
  hook decision do not).

## Gaps

- No implementation beyond the helpers: D1–D9 build on this.
- No rolling re-index of rows whose window has passed: such rows answer time ranges as candidates (`exact: false`),
  correct but slower (D12).
- JMAP Tasks: no types (JSCalendar 2.0 reserves Task).
- RFC 9670 sharing and RFC 8607 managed attachments: out of scope (09 §2).

## Re-run

```sh
node --test 'packages/storage/groupware/test/*.test.ts' 'packages/protocols/dav/test/*.test.ts'
npx tsc --noEmit            # includes test/types/groupware.types.ts
npm run ci
```
