# Open questions

Questions about Haraka v4 that still need a decision. One entry each: what is open, the options, who decides. When
one is settled, delete its entry and put the reason in a code comment or README where the behaviour lives.

"Matt" is the v4 owner; "Matt Simerson" maintains the haraka org on GitHub and npm.

## Release and repository

### Global install of the full suite

`npm i -g haraka haraka-suite` installs both commands. `haraka-suite` declares only the `haraka-suite` bin, because a
second `haraka` bin fails `npm i -g` with EEXIST next to an installed `haraka`. Is a two-package global install
acceptable?

- Options: keep it and document it; give the suite a `haraka` bin and drop `haraka`'s (the MTA-only install loses its
  command); one meta package that depends on both.
- Decides: Matt, with Matt Simerson.

### npm: publish rights, names and `latest`

v4 needs publish rights on `haraka` and the `@haraka` org, agreement on the new `@haraka/*` names (`@haraka/sasl` is
new), and a date when `latest` moves from v3 to v4. Prereleases go to `next` until then.
[plans/publishing.md](plans/publishing.md) has the release plan.

- Decides: Matt Simerson, with Matt.

### Moving v4 into haraka/Haraka on a `v4` branch

- History: keep this repo's history, or squash into one commit.
- Agent rules: sync the org-wide `AGENTS.md`, or keep v4's own section in that repo.
- Publishing: npm trusted publishing must be set up for workflows in that repo.
- Decides: Matt, with Matt Simerson.

### @haraka/config 2.1.1, then delete `config-memo.ts`

`@haraka/legacy` keeps `src/config-memo.ts` (memoised `config.get()`, a CPU fix for v3 plugins and haraka-results) and
`stopLegacyConfigWatchers` (the config watcher's debounce timer is not unref'd) as workarounds for the npm config
loader. Once the 2.1.1 release carries both fixes, delete them. Its path-escape checks (`config.get('../../x')`) must
move upstream with that release or stay here, with their test in `test/security/guards.test.ts`.

- Decides: Matt (release timing).

## Features

### Recipient lanes (haraka/Haraka#3706)

Does v4 build per-recipient lanes as its routing model? v4 routes per recipient by destination class today; v3 queue
plugins still take the whole transaction. [plans/recipient-lanes.md](plans/recipient-lanes.md) has the plan.

- Options: build lanes in v4 with the v3 notes mapped onto them; wait for v3's design to settle; keep today's routing.
- Decides: Matt, with Matt Simerson.

### Bulk outbound: when to start BO1 and BO2

[plans/bulk-outbound.md](plans/bulk-outbound.md) is ready to build: BO1 (MX-site grouping, IP pools, shaping) and BO2
(SQLite and Postgres queue stores). No start date is set.

- Decides: Matt.

### KumoMTA shaping data: licence and attribution

The bulk plan imports KumoMTA's community `shaping.toml` (`haraka shaping import kumo`). Its licence and the attribution
it needs are not checked yet.

- Options: import with attribution once the licence is confirmed; ship only Haraka's own baseline.
- Decides: Matt (licence review).

### Password hash import

The directory verifies only its own scrypt hashes, and every account path (CLI, admin API, `[bootstrap] accounts`) takes
a plaintext password. Accounts moved from Dovecot (`{SHA512-CRYPT}`, `{BLF-CRYPT}`, `{ARGON2ID}`, `{SSHA512}`) or other
crypt(3)/bcrypt/argon2 stores need new passwords; LDAP-backed accounts keep working because LDAP binds.

- Options: accept these hashes on import and rehash to scrypt at the first login; keep plaintext-only import.
- Decides: Matt.

### Per-user PGP encryption

Storage encryption covers mail at rest. Does v4 also need per-user PGP encryption of stored mail (WildDuck-style)?
The `deliver_encrypt` transform hook is the place it would run.

- Options: no; a plugin on `deliver_encrypt`; built in with key management in the webmail.
- Decides: Matt.

### Tombstone trimming

Expunged mail and deleted calendar and contact objects leave tombstones that nothing trims, so stores grow and
`/changes`, QRESYNC and DAV sync never need a full resync. Trimming needs a retention period.

- Options: a scheduled trim with a retention setting (for example 30 days); a `haraka store` command only; keep all.
- Decides: Matt.

### Webmail S/MIME: roots for email certificates

The webmail verifies S/MIME signatures against Node's built-in roots, which are Mozilla's roots trusted for TLS
servers. Some CAs that issue email certificates are trusted by Mozilla for email only and are not in that set, so
their users' signatures show as untrusted until the reader trusts the CA in Settings > S/MIME.

- Options: keep Node's roots (users trust extra CAs themselves); ship Mozilla's email-trust roots as data (from
  `certdata.txt`, MPL-2.0, which the licence allow-list does not include); also accept the operating system's store
  (`getCACertificates('system')`).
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

## Testing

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
