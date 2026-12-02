# x-fixes status

Fixes for d4-dav's requests R2–R4 (docs/d4-dav/requests.md). All done.

## R3: `StoreProcesses.close()` hung after an account was opened (fixed)

Root cause: a store process stops on SIGTERM by awaiting `net.Server.close()`, which resolves only after every
connection has ended. A `StoreClient` connects lazily on its first call (`ensureAccount`, `groupware.open`) and keeps
the socket open, so the store process never exited and `close()` waited on its `exit` event for ever. Before any call
there was no connection, which is why a fresh client did not hang. The conformance harness closed the client before
the processes and so never saw it; `store-service.ts` closes only the processes.

Fix: `runStoreProcess`'s stop ends every client connection (`end`, then `destroy` once flushed) before awaiting the
server, then closes the driver (which commits open groups). A call in flight fails with the client's existing
`STORE_UNAVAILABLE` (temporary), as on a store-process crash.

Tests: `packages/storage/store-sqlite/test/close.test.ts` (opens accounts through the mail and groupware services, then
`close()` within 5 s; it hung before the fix). `packages/kernel/haraka/test/dav.test.ts` now composes 2 store processes
(was in-process SQLite; it also hung without the fix).

## R4: vCard 3.0 wrote `UID;VALUE=uri` (fixed)

Root cause: RFC 6350 makes a 4.0 UID a URI by default, so `UID:ann` parses as type `uri`; RFC 2426 §3.6.7 makes a 3.0
UID text, so the 3.0 writer saw a non-default type and added `VALUE=uri`. Fix: `to3` writes a UID as text. Test:
`codec-vcard.test.ts` "writes a 4.0 URI UID as the 3.0 text UID".

## R2: `DirectoryBackend.principalByAccount?(account)` (added)

- SQL (SQLite, Postgres): `SELECT … WHERE account = $1` (the column is UNIQUE, so indexed).
- LDAP: account ids are hashes of principal ids, so the directory keeps account → principal for every principal it
  returns; an unknown account reads every principal's id once (paged, cached for the cache TTL). See DECISIONS X2.
- `routedDirectory`: asks each backend that has it; present only when one does.
- changes.md row added.

Tests: `directory-sqlite.test.ts`, `directory-postgres.test.ts` (shared checks in `test/support.ts`),
`routed.test.ts`, `ldap.test.ts`.

## Re-run

```
node --test packages/storage/store-sqlite/test/close.test.ts packages/kernel/haraka/test/dav.test.ts
node --test packages/storage/groupware/test/codec-vcard.test.ts
node --test packages/services/auth/test/directory-sqlite.test.ts packages/services/auth/test/routed.test.ts packages/services/auth/test/ldap.test.ts packages/services/auth/test/directory-postgres.test.ts
npm run ci
```

## Gaps / notes for owners

- The groupware 100% gate missed one arm (`o.user ?? ''`, jscontact-out.ts) when the random property tests did not
  generate it; a deterministic case in `codec-jscontact.test.ts` now covers it.

- `packages/kernel/haraka/src/store-service.ts` drain closes the store processes but not its `StoreClient`; harmless now,
  but s-server may want `client.close()` first.
- docs/d4-dav/STATUS.md still lists R3 as open (not my file).
