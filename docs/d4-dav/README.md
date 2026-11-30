# WP-D4: WebDAV core and CardDAV

`@haraka/dav` serves `/dav/` (d0-dav's URL layout, privileges and `dav.ini`) over the groupware store. Decisions:
[DECISIONS.md](DECISIONS.md); state: [STATUS.md](STATUS.md); requests: [requests.md](requests.md).

| File | Contents |
| --- | --- |
| `xml.ts` | XML reader (namespaces, no DTD/entities) and writer |
| `http.ts` | DAV errors and preconditions, store error mapping, multistatus builders, Depth/ETag/body helpers |
| `resource.ts` | `DavPrincipal`, `DavRequest`, `resolve` (path → resource with privileges), privilege checks |
| `props.ts` | live properties (`LIVE_PROPERTIES`, `SUPPORTED_REPORTS`), dead properties, `propstats` |
| `vcard.ts` | address-data (version conversion, property selection), GET negotiation, CARDDAV:filter |
| `carddav.ts` | addressbook-query, addressbook-multiget |
| `handler.ts` | `createDavHandler`: OPTIONS, PROPFIND, PROPPATCH, MKCOL, GET/HEAD/PUT/DELETE, COPY/MOVE, REPORT (sync-collection) |
| `service.ts` | `davService` / `service` (the `config/services` entry `@haraka/dav`), authentication |
| `conformance/dav/server.ts` | a DAV server over the memory store with CalDAVTester's accounts (tsdav and CalDAVTester target it) |
| `conformance/dav/caldavtester.ts`, `expected.json` | the CalDAVTester runner and its documented differences |
| `conformance/dav/radicale.ts`, `radicale-expected.json` | the Radicale black-box differential and its documented differences |

CalDAV (D5) adds its properties to `LIVE_PROPERTIES`, its reports to `SUPPORTED_REPORTS.calendar` and a branch in
`report`; MKCALENDAR is a method entry in `createDavHandler`.

## Sources (clean-room)

RFC 4918, 3744, 3253 (§3.1.5, §3.6), 5397, 5689, 6578, 6764, 6352, 6350, 2426, 9110, 4790, 5051; XML 1.0 and
Namespaces in XML. No server source code was read.
