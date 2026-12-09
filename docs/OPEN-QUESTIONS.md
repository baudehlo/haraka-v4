# Open questions

Questions about Haraka v4 that still need a decision. One entry each: what is open, the options, who decides. When
one is settled, delete its entry and put the reason in a code comment or README where the behaviour lives.

"Matt" is the v4 owner; "Matt Simerson" maintains the haraka org on GitHub and npm.

## Release and repository

### npm: trusted publishing and names

- Trusted publishing: `haraka`, `Haraka`, `haraka-suite` and each new `@haraka/*` name need haraka/Haraka's release
  workflow as their npm trusted publisher, set up like the existing haraka packages. npm sets this per package, so the
  new names also need a way to their first publish.
- Names: agree the new `@haraka/*` names (`@haraka/sasl` is new with the split).

The plan: prereleases go to the `next` dist-tag, and `latest` moves to v4 at 4.0.0.
[plans/publishing.md](plans/publishing.md) has the release flow.

- Decides: Matt Simerson, with Matt.

## Features

### Per-user PGP encryption

Storage encryption covers mail at rest. Does v4 also need per-user PGP encryption of stored mail (WildDuck-style)?
The `deliver_encrypt` transform hook is the place it would run.

- Options: no; a plugin on `deliver_encrypt`; built in with key management in the webmail.
- Decides: Matt.

## Behaviour to confirm

### Password change keeps app passwords

A password change ends web sessions, OAuth grants and protocol logins, but keeps app passwords: they are listed
credentials the user revokes one by one, or all with "sign out everywhere".

- Options: keep; also revoke app passwords; ask the user on the password form.
- Decides: Matt.

### Sharing and calendar defaults

These defaults were built as proposed and flagged for review; none was explicitly confirmed:

- SMTP submission enforces From/Sender against the user's addresses and send rights by default.
- `\Seen` is per user in a person's shared mailboxes, shared in a shared account's (settable per account).
- Shares appear mounted in the sharee's own DAV home as well as at the owner's URLs.
- Inbound iMIP applies only replies, cancellations and updates to known events; new invitations wait for the user.
- Calendar and contact data counts toward the account's storage quota.

[reference/sharing.md](reference/sharing.md) describes the sharing model.

- Decides: Matt.

### Mixed versions in a cluster

During a rolling upgrade the first upgraded node migrates the shared Postgres schemas. An older node then refuses to
restart; whether an older node that keeps running works correctly on the migrated schema is not tested or promised.
[guide/upgrading.md](guide/upgrading.md) tells operators to finish a rollout and to roll back only from backups.

- Options: promise expand-only migrations for one release and test an old node on the new schema; require stopping
  every node for a release with a schema change.
- Decides: Matt.

### `config check` covers only part of the config

`haraka config check` validates smtp.ini, http.ini, the listeners, `config/services` and `config/plugins`. Every
other file (outbound.ini, store.ini, onboard.ini, …) is first checked when its service starts, and an unknown key
(`[retry] max_agee`) is ignored without a warning.

- Options: have `config check` load each listed service's schema; warn on unknown keys at start; keep as is.
- Decides: Matt.

### Multi-host cluster test

The cluster test runs two servers in one process sharing Postgres and S3-compatible storage. No test runs several hosts
behind a load balancer.

- Options: a multi-container test in CI; a manual run on EC2 (`bench/ec2` can start the instances).
- Decides: Matt.

### Real-client checks for Android and Thunderbird

macOS and iOS Mail, Calendar and Contacts were checked by hand; Thunderbird (desktop and Android), K-9 and DAVx⁵ were
not. [guide/real-clients.md](guide/real-clients.md) has the checklist.

- Options: run them against mail.baudehlo.com; leave them to the community.
- Decides: Matt.

### iOS Mail push (XAPPLEPUSHSERVICE)

The IMAP parser and encoder know XAPPLEPUSHSERVICE, but the session does not offer it: it needs an Apple push
certificate. Without it iOS Mail fetches on a schedule.

- Options: get a certificate and build it; leave it out.
- Decides: Matt.

### imap.ini keys the server does not read

`imap.ini [limits]` `max_line`, `max_non_sync_literal`, `max_literals`, `max_nesting`, `max_sequence_ranges`,
`max_search_keys`, `step_budget`, `stream_threshold` and `[timeouts] idle` are in the schema, but the IMAP service
never passes them on: the parser's built-in limits (the same values) and `auth_idle` apply. The config reference marks
them "Not read yet".

- Options: wire them through, with bounds so a setting cannot lift a parser limit without one; drop them from the
  schema.
- Decides: Matt.

## Deferred

Parked by Matt; not needed for 4.0.

### Password hash import

The directory verifies only its own scrypt hashes, and every account path (CLI, admin API, `[bootstrap] accounts`) takes
a plaintext password. Accounts moved from Dovecot (`{SHA512-CRYPT}`, `{BLF-CRYPT}`, `{ARGON2ID}`, `{SSHA512}`) or other
crypt(3)/bcrypt/argon2 stores need new passwords; LDAP-backed accounts keep working because LDAP binds.

- Options: accept these hashes on import and rehash to scrypt at the first login; keep plaintext-only import.
- Decides: Matt, later.
