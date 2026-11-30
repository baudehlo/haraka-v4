# WP-D4/D5: WebDAV core, CardDAV and CalDAV

`@haraka/dav` serves `/dav/` (d0-dav's URL layout, privileges and `dav.ini`) over the groupware store. Decisions:
[DECISIONS.md](DECISIONS.md); state: [STATUS.md](STATUS.md); requests: [requests.md](requests.md).

| File | Contents |
| --- | --- |
| `xml.ts` | XML reader (namespaces, no DTD/entities) and writer |
| `http.ts` | DAV errors and preconditions, store error mapping, multistatus builders, Depth/ETag/body helpers |
| `resource.ts` | `DavPrincipal`, `DavRequest`, `resolve` (path → resource with privileges), privilege checks |
| `props.ts` | live properties (`LIVE_PROPERTIES`, `SUPPORTED_REPORTS`), dead properties, `propstats` |
| `vcard.ts` | address-data (version conversion, property selection), GET negotiation, CARDDAV:filter |
| `reports.ts` | report scope (object, collection, home), report properties, multiget for both kinds |
| `carddav.ts` | addressbook-query |
| `calendar-data.ts` | time ranges, index and expander overlap, calendar-data (selection, expand, limits, jCal, time zones), CALDAV:timezone |
| `caldav.ts` | calendar-query filters, free-busy-query |
| `handler.ts` | `createDavHandler`: OPTIONS, PROPFIND, PROPPATCH, MKCOL, MKCALENDAR, GET/HEAD/PUT/DELETE, COPY/MOVE, REPORT dispatch, sync-collection |
| `service.ts` | `davService` / `service` (the `config/services` entry `@haraka/dav`), authentication |
| `conformance/dav/server.ts` | a DAV server over the memory store with CalDAVTester's accounts (tsdav and CalDAVTester target it) |
| `conformance/dav/caldavtester.ts`, `expected.json` | the CalDAVTester runner and its documented differences |
| `conformance/dav/radicale.ts`, `radicale-expected.json` | the Radicale black-box differential and its documented differences |

Scheduling (D6) adds the outbox POST and inbox delivery as method and report entries in `createDavHandler`.

## Sources (clean-room)

RFC 4918, 3744, 3253 (§3.1.5, §3.6), 5397, 5689, 6578, 6764, 6352, 6350, 2426, 4791, 5545, 7809, 7265, 6638 (§9.1), 9110, 4790, 5051; XML 1.0 and
Namespaces in XML. No server source code was read.
