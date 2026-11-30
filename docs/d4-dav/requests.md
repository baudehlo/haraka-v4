# d4-dav requests to other owners

| # | To | Request | Why |
| --- | --- | --- | --- |
| R1 | parent (`CHANGELOG.md`) | `feat(dav): WebDAV core and CardDAV`, `feat(haraka): compose the groupware store` | new features |
| R2 | s-auth | `DirectoryBackend.principalByAccount?(account)` | groupware quota (D28, V14) and other users' principals (V4, D6 attendee lookup) |
| R3 | t2-store / d3-gwstore | `StoreProcesses.close()` never resolves after any account was opened through the client (`ensureAccount` or `groupware.open`); reproduce: `startStoreProcesses({count: 2})`, `createStoreService(...).ensureAccount('x')`, `procs.close()` | a daemon with store processes cannot shut down cleanly; the dav composition test runs in-process SQLite for now |
| R4 | d1-codec | `vcardCodec.serialize(doc, '3.0')` writes `UID;VALUE=uri:ann` for a 4.0 card whose UID is plain text | vCard 3.0 clients see a needless VALUE parameter |
| R5 | d1-codec | `parseObject('addressbook', …)` accepts a value with control characters (`NOTE:…\x07…`) and a card with two UID lines; RFC 6350 §3.3 VALUE-CHAR excludes controls | CalDAVTester errors/8, errorcondition/PUT/5 (`conformance/dav/expected.json`) |
| R6 | parent (root `package.json`) | scripts `"conformance:caldavtester": "node conformance/dav/caldavtester.ts"`, `"conformance:radicale": "node conformance/dav/radicale.ts --start-radicale"` | the runners beside `conformance:imaptest` |
| R7 | d1-codec / d2-recur | (a) RFC 7809 §3: an object's own VTIMEZONE should win for its events (Brazil/East with DST in the object is indexed by today's IANA rules: CalDAVTester timezones/aliases/4); (b) the codec refuses what CalendarServer relaxes (DURATION:P1DT, `^` parameter escapes, X- properties with VALUE types, CREATED with a leading space) and accepts what it refuses (bad escapes, invalid RRULE/RECURRENCE-ID, control characters): see `CalDAV.errors/PUT/*` and `CalDAV.put/*` in `conformance/dav/expected.json` | interop with odd clients |
| R8 | d7-jmapcal / s-jmap | `JmapServiceOptions.expander` (new, optional) is passed to `createJmapServer`; haraka composes `@haraka/jmap` with `recurrenceExpander` | JMAP expandRecurrences in the suite |
