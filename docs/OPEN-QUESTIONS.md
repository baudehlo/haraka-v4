# Open questions

Questions about Haraka v4 that still need a decision. One entry each: what is open, the options, who decides. When
one is settled, delete its entry and put the reason in a code comment or README where the behaviour lives.

"Matt" is the v4 owner; "Matt Simerson" maintains the haraka org on GitHub and npm.

## Open

### v3 DMARC plugin keys in `config check`

Which v3 DMARC plugin's keys should `haraka config check` note, as it does those of haraka-plugin-spf, -dkim, -arc and
-rspamd? No `haraka-plugin-dmarc` exists on npm or GitHub. The only public v3 DMARC plugin is haraka-plugin-dmarc-perl
(MIT): it reads `dmarc-perl.ini` (`[main] host`, `port`, `timeout`), a file v4 never reads or checks, so it needs no note.

- Options: name the plugin meant (a private or unpublished one), and add its keys to dmarc.ini's v3 notes; drop it.
- Decides: Matt.

## Deferred

Parked by Matt; not needed for 4.0.

### Password hash import

The directory verifies only its own scrypt hashes, and every account path (CLI, admin API, `[bootstrap] accounts`) takes
a plaintext password. Accounts moved from Dovecot (`{SHA512-CRYPT}`, `{BLF-CRYPT}`, `{ARGON2ID}`, `{SSHA512}`) or other
crypt(3)/bcrypt/argon2 stores need new passwords; LDAP-backed accounts keep working because LDAP binds.

- Options: accept these hashes on import and rehash to scrypt at the first login; keep plaintext-only import.
- Decides: Matt, later.

### Multi-host cluster test

The cluster test runs two servers in one process sharing Postgres and S3-compatible storage. No test runs several hosts
behind a load balancer.

- Options: a multi-container test in CI; a manual run on EC2 (`bench/ec2` can start the instances).
- Decides: Matt, later.
