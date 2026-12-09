# Open questions

Questions about Haraka v4 that still need a decision. One entry each: what is open, the options, who decides. When
one is settled, delete its entry and put the reason in a code comment or README where the behaviour lives.

"Matt" is the v4 owner; "Matt Simerson" maintains the haraka org on GitHub and npm.

## Open

### Quickstart's DNS check before the records exist

`haraka quickstart` runs the DNS check right after it prints the records, before anyone can have published them. On
the server those lookups leave "no record" answers in the resolver's cache, so the first check after publishing shows
the records as pending for up to the zone's negative TTL (15 minutes on Route 53). There is no CLI publish or re-check
command to wait in.

- Options: keep the check (it shows what is missing, and the admin UI's publish wait explains the delay); skip it unless
  `--doctor` is given; check only records that already exist on the zone's name servers.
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
