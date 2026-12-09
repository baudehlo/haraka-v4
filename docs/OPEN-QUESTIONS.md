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

### v4 built-ins that duplicate haraka org repos

Before the move to haraka/Haraka, decide per overlap whether v4 keeps its own implementation (an installed
`haraka-plugin-<name>` still wins over a built-in of that name), replaces the org repo as its next major, or drops the
built-in for the org package.

| v4                                                                       | Org repo                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `@haraka/mailauth` (native spf, dkim, dmarc, arc, dkim_sign, ARC sealer) | `haraka-plugin-mailauth`, `haraka-plugin-spf`, `haraka-plugin-dkim` |
| `@haraka/rspamd`                                                         | `haraka-plugin-rspamd`                                              |
| `@haraka/clamav`                                                         | `haraka-plugin-clamd`                                               |
| TLS and OCSP stapling in `haraka`                                        | `haraka-tls`, `ocsp`                                                |

Partial overlaps: delivery-time aliases (`haraka-plugin-aliases`), lanes (`haraka-plugin-recipient-routes`,
`haraka-plugin-qmail-deliverable`), outbound shaping (`haraka-plugin-outbound-rate-limit`, `haraka-plugin-limit`), the
suite's LDAP directory (`haraka-plugin-ldap`, `haraka-plugin-auth-ldap`, `haraka-plugin-rcpt-ldap`), v4's message
parser (`email-message`, `message-stream`; v3 plugins still get those).

- Options per row: keep v4's built-in; make v4's code the org repo's next major (suggested for mailauth); drop
  the built-in.
- Decides: Matt, with Matt Simerson.

## Features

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

### Should queue/smtp_forward own an exclusive lane?

haraka/Haraka#3709's Routing-Lanes.md names an in-session forward as the case for an exclusive lane, but its
smtp_forward owns no lane, so v4's follows it: with `check_recipient`, the forward takes every recipient of the message,
also one another plugin accepted. Owning the lane conditionally (only with `check_recipient`) would keep its `queue`
hook for unlaned mail, but its `get_mx` would no longer route relayed mail from a forwarded domain
(`domain_selector=mail_from`), since an owner's `get_mx` runs only for its own lane.

- Options: keep v3's (no lane); own the lane with `check_recipient` and accept the `get_mx` change; wait for v3.
- Decides: Matt Simerson (v3 first), then Matt.

### Event export: how much may a crash or power loss lose?

Every worker keeps its own event log, so each write and fsync of it is paid once per worker: their cadence is most of
the export's CPU cost per message at `smtp.ini nodes = 16`. The log now writes queued events every 100 ms (and on a
process exit, an uncaught exception included) and fsyncs every second (`fsync_interval`, was 100 ms). A SIGKILL or
OOM kill loses up to 100 ms of events (was 10 ms), a power loss up to about 1.1 s (was about 110 ms); the deliveries
themselves are unaffected, and an event that reached the log still ships at least once.

- Options: keep these; go back to 10 ms and 100 ms and accept the cost; fsync off by default (a power loss then
  loses what the kernel had not written back, up to about 30 s).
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

### Bulk sending: worker count on the SQLite queue

The EC2 bulk runs (docs/BENCHMARKS-BULK.md) ran v4 from `dist` (`USE_DIST=1`) at `nodes` 16 and 4. With
`queue.ini store = sqlite`, 4 workers beat 16 on every metric: 1,155 vs 838 msg/s unshaped, 0.99× vs 0.88× of a
site's rate limit, 1.19 vs 2.09 ms CPU per message, 761 vs 1,475 MB. Every worker writes the one queue file, and each
holds 1/N of every site limit. Should bulk installs run fewer delivering workers, should site limits be shared instead
of split, or is a note in the guide enough?

- Options: document a small `nodes` for bulk on SQLite; share site limits through the supervisor; leave it.
- Decides: Matt.
