# s2-imap STATUS

Branch `s2-imap`. WP-S2 of [docs/s0-share/DESIGN.md](../s0-share/DESIGN.md) §7: sharing over IMAP. Decisions:
[DECISIONS.md](DECISIONS.md). Shared-file requests: [requests.md](requests.md).

## Done

- Sessions open every account, the own one too, through `SharingService` (`SessionAccounts`); the composed `imap`
  service takes `sharingServiceRef` when a directory is composed, else `soloSharing`.
- NAMESPACE (RFC 2342) with `imap.ini [namespace] other, shared`; names `Other Users/<login>/...`,
  `Shared Folders/<name>/...`; LIST/LSUB/LIST-EXTENDED (SUBSCRIBED, RETURN MYRIGHTS/STATUS/METADATA) across accounts with
  placeholders; CREATE/RENAME namespace rules.
- SELECT/EXAMINE/STATUS/FETCH/STORE/APPEND/COPY/MOVE/EXPUNGE/CLOSE/REPLACE on shared mailboxes; READ-ONLY and
  PERMANENTFLAGS from the rights; cross-account COPY/MOVE through `copyFrom` (same blob).
- GETACL/SETACL/DELETEACL/LISTRIGHTS/MYRIGHTS with logins, `$group`, `anyone` (`resolveGrantee`/`granteeName`), the
  grant rule SH4 in the view, one answer for non-targets.
- Per-user \Seen (and shared seen mode), subscriptions, /private metadata; CONDSTORE MODSEQs of per-user changes.
- Revocation while selected: `NO [NOPERM]`, no BYE (SH16). IDLE on shared mailboxes; NOTIFY and MULTISEARCH across
  accounts through the views (SH17); GETQUOTAROOT/GETQUOTA name the owner's root and limits.
- POP3 stays the own INBOX (test through createServer).
- Store texts for NONEXISTENT/NOPERM replaced by fixed texts (invariant 2).

## Numbers

- Matrix: `packages/protocols/imap/test/sharing-matrix.test.ts` runs all 35 IMAP rows of `ENFORCEMENT_MATRIX`, 300 cases of
  `expandMatrix()`, over IMAP against a createServer (store + IMAP + directory), on the memory store and on store-sqlite
  in process: all pass.
- `packages/protocols/imap/test/sharing-session.test.ts`: 20 tests (invariants 2, 3, 4, 7, 10 and the IMAP surfaces);
  `packages/protocols/pop3/test/sharing.test.ts`: invariant 5.
- imaptest has no ACL or NAMESPACE scripts (none in its src/tests). Its compliance run after the change (memory store,
  solo sharing): base protocol 0/460 failed, extensions 7/357, all `uidbatches`, as before.
- Dovecot 2.4.5 black-box differential for ACL/NAMESPACE: [dovecot-acl.md](dovecot-acl.md) (every difference is a
  recorded choice).
- packages/protocols/imap coverage (package tests only): lines 99.6%, branches 95.8%, functions 97.1%.

## Gaps

- The matrix suite runs on memory and SQLite, not on Postgres (add an entry to `STORES` in
  `sharing-matrix.test.ts` with `conformance/store/postgres.ts`'s `lazyPostgres`).
- Sieve `fileinto` into another's mailbox and the SMTP sender check (DESIGN §5.4) are not in this branch's ownership.

## Re-run

```sh
node --test packages/protocols/imap/test/sharing-matrix.test.ts packages/protocols/imap/test/sharing-session.test.ts \
  packages/protocols/pop3/test/sharing.test.ts
node --test 'packages/protocols/imap/test/**/*.test.ts'
node packages/protocols/imap/test/dovecot-acl-diff.ts   # Docker
npm run ci
```
