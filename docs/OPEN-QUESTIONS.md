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

### Traffic shaping with the file queue and more workers than a site's connections

With the file queue each worker leases only its own items (they are partitioned by id). A worker that gets no part of
a site's connection limit (`smtp.ini nodes` above the limit, e.g. 16 workers and the baseline's 10) never delivers
its items for that site: they wait until a config change gives it a part. The outbound README says the other workers
deliver them, which holds only for the SQLite queue.

- Options: give every worker at least one connection with the file queue (the host may open up to `nodes`
  connections to a small site); refuse `[shaping] enabled` with the file queue when `nodes` exceeds a limit; let a
  worker without a part hand its items over (a lease without the partition check).
- Decides: Matt.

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

### Bulk benchmark: v4 from source, and `nodes`

`bench/ec2/bulk.sh` runs v4 from its TypeScript source (`USE_DIST=0`). Type stripping costs each process about 27 MB
of anonymous memory that an npm install (compiled `.js`) does not have: 8 idle workers hold 762 MB from source, 521 MB
from `dist`. On the local BO4 harness (8 CPUs, `campaign-shaped`, 30 000 recipients) CPU per message and memory grow
with `nodes` (1: 1.24 ms and 324 MB at the peak, 2: 1.6 ms and 433 MB, 8: 2.2–2.6 ms and 877 MB), and the delivered
rate does not: the processes share one SQLite write lock and the site limits cap it.

- Options: `USE_DIST=1` for the v4 rows of `bulk.sh`; `HARAKA_NODES=2` for them; keep both as they are.
- Decides: Matt.
