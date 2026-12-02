# x-fixes decisions

| # | Decision | Why | Main alternative | How to change |
| --- | --- | --- | --- | --- |
| X1 | A stopping store process ends its client connections before closing the server and driver; in-flight calls fail `STORE_UNAVAILABLE` (temporary) | `net.Server.close()` waits for clients that never disconnect; shutdown must not depend on the protocol process | the supervisor SIGKILLs after a grace period (loses the final group commit) | `runStoreProcess` in `packages/storage/store-sqlite/src/process.ts` |
| X2 | LDAP `principalByAccount`: a map from every principal returned, and on a miss one paged search of all principal ids, at most once per cache TTL | `ldapAccountId` is a one-way hash, and changing it would orphan stored accounts | a configured LDAP attribute holding the account id | `principalByAccount` / `#readAccountOwners` in `packages/services/auth/src/directory/ldap.ts` |
| X3 | A vCard 3.0 UID is always written as text | RFC 2426 §3.6.7 defines UID as text only | keep `VALUE=uri` for values that look like URIs | `to3` in `packages/storage/groupware/src/codec/vcard.ts` |
