# @haraka/dav

CalDAV and CardDAV: WebDAV over the groupware store, mounted at `/dav/` on the server's shared HTTP listener. The `dav`
service (`config/services` line `@haraka/dav`) runs in the server process; the `store` service provides the groupware
store it reads.

## What it does

- WebDAV (RFC 4918): PROPFIND Depth 0/1 (propname, allprop, include), PROPPATCH (atomic; dead properties on
  collections), MKCOL and extended MKCOL, GET/HEAD/PUT/DELETE with strong ETags, If-Match/If-None-Match, COPY/MOVE
  within the home, OPTIONS with the DAV header. No locking (class 2).
- Principals and ACL reporting: `current-user-principal`, `current-user-privilege-set`, `supported-privilege-set`,
  `owner`, `principal-collection-set`.
- `sync-collection` REPORT over the store's sync tokens and tombstones, with a limit and 507 truncation.
- RFC 6764 well-known redirects: `/.well-known/caldav` and `/.well-known/carddav` → `/dav/` (301).
- CardDAV: `addressbook-home-set`, `supported-address-data`, `max-resource-size`, `addressbook-query` (prop-filter,
  param-filter, text-match with three collations, is-not-defined, anyof/allof, limit), `addressbook-multiget`,
  `address-data` with vCard 3.0/4.0 conversion and property selection, GET content negotiation, `no-uid-conflict`.
- CalDAV: calendar homes, calendar collections and the scheduling inbox/outbox paths; calendar objects through
  PUT/GET/DELETE and `sync-collection`.
- Groupware quota: the directory's STORAGE limit less mail usage (507 `DAV:quota-not-exceeded`); other users'
  principals are readable through the directory.
- Authentication through `@haraka/auth`'s web verifier (Basic with app passwords, Bearer, the webmail cookie), else
  Basic against the directory. Basic over plain HTTP is refused unless `allow_insecure`.

## Public API

- Service: `service` (`davService()`), `davService(options?)` (seams `parser`, `expander`, `imip`, `now`). Needs
  `groupwareServiceRef`; uses `webAuthServiceRef` or `directoryServiceRef`. HTTP mounts: `/dav` (`user`), the
  well-known paths (`none`). Health: `dav`.
- `createDavHandler`, `wellKnownMounts`, `davPrincipal`, `directoryDavAuthenticator`, `DAV_COMPLIANCE`, `DAV_PREFIX`,
  `WELL_KNOWN_PATHS`, path parsing, privileges, properties, the XML parser and writer, vCard selection helpers.
- `davConfigShape`, `DavConfig`.
- `sharedPrivileges(resource, rights)`: a non-owner's DAV:current-user-privilege-set from its rights letters
  (docs/s0-share/DESIGN.md §1; used from WP-S4).

## Configuration

`dav.ini` (also read by the server's `store` service for the groupware limits and names):

| Section | Keys (defaults) |
| --- | --- |
| `[main]` | `allow_insecure` (false) |
| `[limits]` | `max_resource_size` (10MB), `max_collections` (100), `max_objects_per_collection` (100000), `max_results` (5000), `max_instances` (10000) |
| `[index]` | `past` (730d), `future` (730d) |
| `[calendar]` | `default_name` (`Calendar`), `default_timezone` (empty = UTC) |
| `[addressbook]` | `default_name` (`Contacts`) |
| `[scheduling]` | `imip` (true), `inbound` (`updates`; `off`, `all`), `require_aligned` (true) |

## Standards

RFC 4918 (WebDAV), 5689 (extended MKCOL), 5397, 3744 (ACL properties), 6578 (sync), 6764 (discovery), 6352
(CardDAV), 7617 (Basic). CalDAV (RFC 4791) and scheduling (RFC 6638) only in part; see the gaps.

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/config`, `@haraka/groupware`, `@haraka/auth`, `haraka` (service types).
- Used by: `haraka` (its `store` service reads `davConfigShape`), `bundle` (quickstart).

## Tests

```sh
node --test 'packages/dav/test/**/*.test.ts' packages/haraka/test/dav.test.ts
npm run conformance:caldavtester    # CalDAVTester CardDAV suites in a container (Docker)
npm run conformance:radicale        # black-box differential against Radicale (Docker; --start-radicale)
node conformance/dav/server.ts --port 40080   # a DAV server for manual clients
```

`tsdav.test.ts` runs the tsdav client (discovery, list, create/update with If-Match, sync, delete). CalDAVTester
differences are listed in `conformance/dav/expected.json`, Radicale differences in
`conformance/dav/radicale-expected.json`.

## Limits and gaps

- No CalDAV REPORTs (`calendar-query`, `calendar-multiget`, `free-busy-query`) and no MKCALENDAR; no implicit
  scheduling (no iMIP service is provided).
- No expand-property or principal-property-search REPORTs.
- The codec accepts control characters and repeated UIDs that CalDAVTester expects refused.

Details: [docs/d4-dav/STATUS.md](../../docs/d4-dav/STATUS.md), [docs/d4-dav/DECISIONS.md](../../docs/d4-dav/DECISIONS.md),
[docs/d0-dav/README.md](../../docs/d0-dav/README.md), [docs/d0-dav/DECISIONS.md](../../docs/d0-dav/DECISIONS.md).
