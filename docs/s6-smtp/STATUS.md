# s6-smtp STATUS

Branch `s6-smtp`. The sharing paths no protocol agent owned (docs/s0-share/DESIGN.md §5.4): SMTP submission send
rights (SH12, SH35) and Sieve delivery into other accounts (SH36). Decisions: [DECISIONS.md](DECISIONS.md). Shared-file
requests: [requests.md](requests.md).

## Done

- **One send-as rule** (`@haraka/store` `checkSubmission`, `submissionRight`, `ownsAddress`, `primaryAddress`):
  From addresses need a right (own, alias, `as`, `on-behalf`); on behalf the Sender must be the user's own or is
  added; MAIL FROM is a From address or has a right of its own. JMAP `EmailSubmission/set` and `Identity/set` now call
  it (s3-jmap's rule moved, changes.md row).
- **SMTP submission** (`packages/kernel/haraka/src/smtp/sender-check.ts`): `smtp.ini [listener:*] sender_check` (unset: on
  when `auth = required`); MAIL FROM refused at MAIL, From/Sender at the end of DATA, `550 5.7.1 …`; on behalf adds
  `Sender:`; 451 4.7.1 when the directory fails; an MTA-only install (no store) checks own addresses and aliases.
- **Sieve** (`packages/services/deliver/src/shared.ts`, `service.ts`; `packages/protocols/sieve/src/runner.ts`): `fileinto
  "Other Users/<owner>/<folder>"` / `"Shared Folders/<account>/<folder>"` posts through the script owner's `MailView`
  with `p`; else (no right, unknown, full, target failing) keeps the message and logs it; never creates mailboxes there;
  flags filtered by the rights; the target owner's quota. `mailboxexists` is true there only with `p`.
- **Shared accounts**: mail to support@ lands in its INBOX; one \Seen for the team in shared seen mode (tested).
- **Matrix**: `packages/kernel/haraka/test/sharing-matrix-mail.test.ts` runs every case of `expandMatrix()` for the rows
  `smtp.from.as`, `smtp.from.on-behalf` and `sieve.fileinto` (owner, grantee, missing-p, none, group, anyone,
  other-tenant, revoked) over SMTP through createServer (store + smtp + deliver) on the memory store and store-sqlite:
  all pass.
- **IMAP matrix on Postgres** (s2-imap's gap): `packages/protocols/imap/test/sharing-matrix.test.ts` takes a store per run
  (memory, sqlite, postgres via `lazyPostgres`, schema dropped after): all 35 rows pass on Postgres.

## Tests

- `packages/storage/store/test/sharing-submission.test.ts` (the rule; `submission.ts` 100%).
- `packages/kernel/haraka/test/sharing-submission.test.ts`: 12 tests (every refusal, as, on behalf, listeners, revocation,
  MTA-only install, directory failure).
- `packages/kernel/haraka/test/sharing-sieve.test.ts`: 8 tests (p, refusals, no create, quota, Shared Folders, mailboxexists,
  revocation, shared seen mode).
- `packages/kernel/haraka/test/sharing-matrix-mail.test.ts`: the matrix rows above.

## Gaps

- An error opening the target account's view defers the whole delivery (retried by the queue); errors after it keep
  the message (M10).
- A Sieve script of a shared account (support@) is the account's own; only admins manage it (ManageSieve logs in as a
  user). Unchanged here.

## Re-run

```sh
node --test packages/storage/store/test/sharing-submission.test.ts packages/kernel/haraka/test/sharing-submission.test.ts \
  packages/kernel/haraka/test/sharing-sieve.test.ts packages/kernel/haraka/test/sharing-matrix-mail.test.ts
node --test packages/protocols/imap/test/sharing-matrix.test.ts   # memory, sqlite, Postgres (Docker)
npm run ci
```
