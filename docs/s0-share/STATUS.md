# s0-share STATUS

Branch `s0-share`. WP-S0: the sharing design and interface freeze. Owns docs/s0-share/** and the sharing type
surfaces in core, store, groupware, jmap, imap and dav. Docs: [DESIGN.md](DESIGN.md), [DECISIONS.md](DECISIONS.md),
[decisions-needed.md](decisions-needed.md), [requests.md](requests.md).

## Done

- Rights model (`@haraka/core` rights.ts): RFC 4314 letters plus site digits `0 1 2`, per-kind supported sets,
  virtual `c`/`d`, calendar ties, presets, parse / change / normalise, effective rights over principal + groups +
  `anyone`, the grant rule, the JMAP mapping both ways (Mailbox + mayShare, Calendar, AddressBook).
- Access-layer contract (`@haraka/store` sharing/contract.ts): `SharingService` + `sharingServiceRef`, `MailView`,
  `GroupwareView`, `Actor`, `AccessibleAccount`, `AccountShare` (templates + send right), settings (seen mode),
  `ShareEvent`, `PrincipalResolver`, per-user calendar types, `AccountSharingDriver`, `ShareIndexDriver`,
  `SharingDriver`; `MailStoreDriver.open(..., { perUser })`; `GW_NO_PERMISSION`.
- Enforcement matrix (`@haraka/store` sharing/matrix.ts): 101 rows over IMAP, JMAP, DAV, SMTP, Sieve and MCP;
  `expandMatrix` gives 825 cases (owner, grantee, each missing right, none, group, anyone, other tenant, revoked);
  `matrixMarkdown` renders DESIGN §6.
- Protocol type surfaces: JMAP RFC 9670 / mail-sharing objects and principal id encoding; IMAP RFC 2342 namespace
  helpers; DAV `sharedPrivileges` and the ACL/share privileges.
- Tests: `packages/kernel/core/test/rights.test.ts`, `packages/storage/store/test/sharing-matrix.test.ts`,
  `packages/protocols/jmap/test/sharing.test.ts`, `packages/protocols/imap/test/namespace.test.ts`,
  `packages/protocols/dav/test/shared-privileges.test.ts` (each new file 100% lines/branches/functions); type tests
  `test/types/sharing.types.ts` (core's calendar rights equal the groupware contract's `CalendarRights`; auth's
  `Principal` fits `SharingPrincipal`; views fit the store APIs; bad shapes refused).
- Design: DESIGN.md §1–§7 (rights, principals and groups, the access layer, per-user state, IMAP/JMAP/MCP/DAV/
  submission/Sieve surfaces, the matrix and invariants, work packages S1–S5); 46 decisions; 23 open-question rows.

## Gaps (for the build WPs)

- Nothing enforces yet: `StoreService` still answers `OWNER_RIGHTS` (with virtual `c`/`d` letters) from `myRights`;
  IMAP SETACL stores login names. WP-S1 replaces both (DESIGN §7).
- The driver `perUser` option is declared, not implemented (WP-S1, with conformance-kit cases).
- `conformance/sharing/` (the runner over `expandMatrix`) is WP-S1's.
- DAV proxy principal paths (`/dav/principals/<account>/calendar-proxy-*/`) are specified, not in `paths.ts` (WP-S4).

## Re-run

```sh
node --test packages/kernel/core/test/rights.test.ts packages/storage/store/test/sharing-matrix.test.ts \
  packages/protocols/jmap/test/sharing.test.ts packages/protocols/imap/test/namespace.test.ts packages/protocols/dav/test/shared-privileges.test.ts
npx tsc --noEmit             # includes test/types/sharing.types.ts
node -e "import('@haraka/store').then(m=>process.stdout.write(m.matrixMarkdown()))"   # DESIGN §6 table
npm run ci
```
