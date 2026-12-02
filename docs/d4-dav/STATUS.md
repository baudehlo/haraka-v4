# d4-dav STATUS

Branch `d4-dav`. Owns `packages/protocols/dav`, `conformance/dav`, the groupware composition in `packages/kernel/haraka`
(`store-service.ts`, `test/dav.test.ts`) and the `@haraka/dav` lines in quickstart and `examples/suite`.

## Done

- WebDAV core (RFC 4918): PROPFIND Depth 0/1 (infinity and missing Depth refused), propname/allprop/include,
  PROPPATCH (atomic, protected properties 403 + 424, dead properties on collections), MKCOL and extended MKCOL
  (RFC 5689), GET/HEAD/PUT/DELETE with strong ETags, If-Match/If-None-Match (lists, `*`, weak tags), COPY/MOVE within
  the home (Overwrite, 502 for another host), 409/412/403/405/507 cases, OPTIONS with the DAV header.
- RFC 5397 current-user-principal, RFC 3744 current-user-privilege-set / supported-privilege-set / owner /
  principal-collection-set, RFC 6578 sync-collection (store tokens, tombstones, limit, 507 truncation), RFC 6764
  well-known redirects.
- CardDAV (RFC 6352) on d1's codec: addressbook-home-set, supported-address-data, max-resource-size,
  addressbook-query (prop-filter, param-filter, text-match with three collations, is-not-defined, anyof/allof, limit),
  addressbook-multiget, address-data with vCard 3.0/4.0 conversion and property selection, GET negotiation,
  no-uid-conflict with the existing href.
- Groupware quota (D28) from the directory's STORAGE limit less mail usage (507 DAV:quota-not-exceeded); other users'
  principals readable through `principalByAccount`.
- Composition: the `store` service provides `groupwareServiceRef` on the same driver with `dav.ini` limits and names;
  `@haraka/dav` in quickstart and `examples/suite` services; `dav.ini` written by quickstart. The in-process SQLite
  driver is now closed on drain.
- Oracles: tsdav (MIT) client test (discovery via well-known, address book listing, create/read/update with
  If-Match, 412 on a stale ETag, sync-collection, delete). CalDAVTester (Apache-2.0) CardDAV suites in a
  `python:2.7-slim` container: 223 tests, 129 ok, 37 skipped (features we do not claim), 57 documented differences in
  `conformance/dav/expected.json`, 0 unexpected. With the CalDAV suites (27 files plus 5 scheduling files, no sharing): 1159
  tests, 648 ok, 187 skipped, 324 documented differences, 0 unexpected. Most scheduling differences are
  CalendarServer's urn:x-uid: address rewriting and the inbox-count cascades after it. Radicale 3.9.2 black-box differential: 32 steps, 11 differences,
  each documented in `conformance/dav/radicale-expected.json` (every one is Radicale departing from an RFC, a layout
  difference, or 200 vs 204); sync, query and multiget answers match.
- Tests: `packages/protocols/dav/test` (XML, WebDAV, CardDAV, units), `packages/kernel/haraka/test/dav.test.ts` (SQLite composition,
  Basic via the directory, the web verifier). Coverage of `packages/protocols/dav/src`: 99.8% lines, 96.4% branches, 98.3%
  functions; `paths.ts`/`privileges.ts` 100%.

- CalDAV (WP-D5, RFC 4791): calendar collections and properties (component sets, time zones by id and VTIMEZONE,
  transparency, collations, max-resource-size, max-instances), MKCALENDAR, calendar-query (comp/prop/param filters,
  text-match, time ranges on components, properties and alarms, validated filters), calendar-multiget,
  free-busy-query, VTODO, calendar-data partial retrieval, expand, limit-recurrence-set, limit-freebusy-set, jCal,
  RFC 7809 time zones by reference (calendar-timezone-id, CalDAV-Timezones), queries across the home. Recurrences
  through D2's expander (index inside its window, expansion beyond it).
- Composition: `@haraka/dav` gets `recurrenceExpander` (JMAP defaults to it); the store's verify parses with
  `groupwareParser`. Tested end to end in `packages/kernel/haraka/test/dav.test.ts` (CalDAV beyond the index window, JMAP
  `expandRecurrences`, verify without problems).

- Scheduling (WP-D6, RFC 6638 / 5546 / 6047): implicit scheduling on CalDAV PUT/DELETE (organizer REQUEST/CANCEL,
  attendee REPLY, SCHEDULE-AGENT, SCHEDULE-FORCE-SEND, SCHEDULE-STATUS, Schedule-Tag rules), local delivery into the
  attendee's calendar and scheduling inbox, iMIP out through the outbound queue (DKIM-signed), iMIP in as the native
  `imip` plugin on `delivered_local` (alignment, `dav.ini [scheduling]` policy, `imip_*` hooks composed into
  HarakaHooks), free-busy by outbox POST, schedule-default-calendar-URL, calendar-user-type. JMAP
  `sendSchedulingMessages` goes through the same scheduler; applied iTIP records CalendarEventNotifications. GET
  exports a calendar or address book. End to end: `packages/kernel/haraka/test/scheduling.test.ts` (CalDAV invite → bob's
  calendar locally, carol by iMIP in the queue, carol's REPLY through SMTP → alice's PARTSTAT; JMAP notification and
  JMAP-sent invitation).
- MCP calendar tools tell participants only with `mail:send` (V43; `packages/protocols/mcp/test/pim.test.ts`).
- R7(a): an object's own VTIMEZONE wins over IANA rules (`customZones`, groupware).

## Gaps

- Store processes do not shut down after an account was opened (R3, store-sqlite).
- CalDAVTester differences worth closing: control characters and repeated UIDs accepted by the codec (R5).
- No expand-property / principal-property-search REPORTs (iOS uses them for discovery niceties, not for sync).

## Re-run

```sh
node --test packages/protocols/dav/test/*.test.ts packages/kernel/haraka/test/dav.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/protocols/dav/src/**' --test-force-exit packages/protocols/dav/test/*.test.ts packages/kernel/haraka/test/dav.test.ts
node conformance/dav/caldavtester.ts --output conformance/work/caldavtester.log   # docker; clones CalDAVTester + PyCalendar
node conformance/dav/radicale.ts --start-radicale --radicale-port 40232                # docker
node conformance/dav/server.ts --port 40080                                       # a DAV server for manual clients
npm run ci
```
