# d4-dav requests to other owners

| # | To | Request | Why |
| --- | --- | --- | --- |
| R1 | parent (`CHANGELOG.md`) | `feat(dav): WebDAV core and CardDAV`, `feat(haraka): compose the groupware store` | new features |
| R2 | s-auth | `DirectoryBackend.principalByAccount?(account)` | groupware quota (D28, V14) and other users' principals (V4, D6 attendee lookup) |
| R3 | t2-store / d3-gwstore | `StoreProcesses.close()` never resolves after any account was opened through the client (`ensureAccount` or `groupware.open`); reproduce: `startStoreProcesses({count: 2})`, `createStoreService(...).ensureAccount('x')`, `procs.close()` | a daemon with store processes cannot shut down cleanly; the dav composition test runs in-process SQLite for now |
| R4 | d1-codec | `vcardCodec.serialize(doc, '3.0')` writes `UID;VALUE=uri:ann` for a 4.0 card whose UID is plain text | vCard 3.0 clients see a needless VALUE parameter |
