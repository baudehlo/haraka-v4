# s1-store STATUS

Branch `s1-store`. WP-S1 of [docs/s0-share/DESIGN.md](../s0-share/DESIGN.md) §7: sharing in the store and the
directory. Decisions: [DECISIONS.md](DECISIONS.md). Shared-file requests: [requests.md](requests.md).

## Milestone 1 (for S2, S3, S4): done

- **SharingService** (`createSharingService`, `@haraka/store`): `MailView` and `GroupwareView` enforce DESIGN §1/§3 on
  every call, the owner's account included; account shares (templates on every object, copied to new ones, parent
  ACL inheritance SH45), send rights and `sendAs`, settings (seen mode), `accounts()`, `resolveGrantee`/`granteeName`,
  ShareEvents (individual grantees, SH46), `watchAccess` over the notifier, `forgetPrincipal`, `store.ini [sharing]`
  (`enabled`, `membership_ttl`, `max_grants`, `users_may_share_with_anyone`, `freebusy`, `directory_book`).
- **Per-user state** (`StoreService.open(account, signal, { perUser, seen })`): \Seen, subscriptions, `/private`
  metadata on memory, SQLite and SQLite store processes; per-user change-log entries; COPY/MOVE carry every
  principal's \Seen.
- **Sharing rows** in each account's groupware storage on memory, SQLite and Postgres (`gw_sharing`); collection ACL
  and per-user changes move sync tokens.
- **Share index**: memory, `sharing.sqlite` (SQLite installations), Postgres tables (`PostgresDriver.shareIndex`).
- **Postgres**: per-user state in the mail driver; matrix, invariants, rows and index kits run on Postgres too.
- **Addressing without `l`**: `MailView.find(name)`; RSVP with `1` through `GroupwareView.put` (S1-27).
- **Directory** (`@haraka/auth`): `directoryPrincipals` (ids, accounts, logins, addresses, `$group`, transitive groups
  depth 8, tenant search); SASL refuses shared principals (passwords, SCRAM, tokens).
- **Admin API** (`@haraka/auth`): `GET /api/v1/accounts/:account/shares`, `PUT`/`DELETE …/shares/:grantee`
  (body `{ rights: { mailbox?, calendar?, addressbook? }, send: 'as' | 'on-behalf' | null }`; grantee = id, login,
  address, `$group` or `anyone`), `GET`/`PUT …/sharing-settings` (`{ seen }`).
- **LDAP**: groups through `memberOf` (transitive), `$group` and principal search (`LdapDirectory.search`).
- **`haraka store verify [--repair] [account...]`**: mail verify and the share index over the running server.
- **Index verify/repair**: `SharingService.verifyIndex(accounts, repair)` (SH15); crash loop
  `packages/storage/store-sqlite/test/sharing-crash.test.ts` (kill -9 while granting: acknowledged grants survive, index
  repairs to clean).
- **Composition**: the `store` service provides `sharingServiceRef` (`packages/kernel/haraka/src/store-service.ts`).
- **Matrix**: `conformance/sharing/matrix-kit.ts` runs all 101 rows of `ENFORCEMENT_MATRIX` (825 cases of
  `expandMatrix`) at the store level on memory, SQLite and Postgres: green. `conformance/sharing/invariants-kit.ts`: DESIGN §6
  invariants 1–4 and 7–12 (5 and 6: POP3 is S2's; SASL in `packages/services/auth/test/sharing.test.ts`).

## How S2/S3/S4 use it

- `const sharing = services.get(sharingServiceRef)`; per session `actor = await sharing.actor(identity.principal)`.
- Open every account, the own one too, with `sharing.openMail(actor, account)` / `openGroupware(actor, account)`.
  The views are `AccountStore` / `GroupwareStore`; refusals are `STORE_NO_MAILBOX` (unknown), `STORE_NO_PERMISSION`
  (known, right missing), `GW_NO_COLLECTION` / `GW_NO_PERMISSION`.
- `view.myRights(id)` ('' for unknown), `view.mailboxes()` (only `l`, with `myRights`), `getAcl`/`setAcl` take
  `Grantee` identifiers: translate with `sharing.resolveGrantee(actor, text)` and `sharing.granteeName(grantee)`.
- IMAP (S2): selected-state commands after a revocation get `STORE_NO_MAILBOX`; answer `NO [NOPERM]` there
  (RFC 4314 §5.1.1). Sieve `fileinto` into another's mailbox: `view.postTarget(name)` then `append` with origin
  `{ protocol: 'deliver' }` (needs `p`). Cross-account COPY/MOVE: `target.copyFrom(source, …)`.
- JMAP (S3): session accounts from `sharing.accounts(actor)` (`subscribed`, `send`, `mayCreate`, `readOnly`);
  push from `watchAccess`; ShareNotification from `shareEvents`/`dismissShareEvents`; availability from
  `GroupwareView.freeBusy(range)`; Delegation from `accountShares`/`setAccountShare`.
- DAV (S4): `GroupwareView.accountRights('calendar')` for MKCALENDAR (`k`), the outbox (`iw`, `1`) and the inbox
  (`r`); `collection(id).acl` is non-null only for holders of `a`; `perUser`/`setPerUser` for VALARM/TRANSP.
  Note: the DAV "read" preset `lrs0` needs `s` from a granter that is not the owner (SH4); grant the intersection
  with the granter's rights or the share fails.

## Milestone 2: done (see the bullets above); remaining gaps

- A routed directory (internal + LDAP by domain) searches only the internal one (`admin.listPrincipals`).
- Per-user calendar merge/split: S4 built them in `packages/protocols/dav/src/per-user.ts` (DAV VALARM overlay); a sharee's PUT
  needs `w`, `2` as organizer, or `1` for an RSVP (S1-27).
- Orphans (S1-24): per-user mail rows of forgotten principals, ACL rows of deleted collections.

## Re-run

```sh
node --test packages/storage/store/test/sharing-memory.test.ts packages/storage/store/test/sharing-units.test.ts \
  packages/storage/store/test/memory-contract.test.ts packages/storage/store-sqlite/test/contract.test.ts \
  packages/storage/store-sqlite/test/processes.test.ts packages/storage/store-sqlite/test/sharing.test.ts \
  packages/services/auth/test/sharing.test.ts packages/kernel/haraka/test/sharing.test.ts
npm run ci
```
