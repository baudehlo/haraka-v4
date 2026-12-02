# LDAP directory

`createLdapDirectory(options)` in `packages/services/auth/src/directory/ldap.ts`: a read-only `DirectoryBackend` over LDAP
(RFC 4511) using `ldapts` (MIT). Capabilities: `write: false`, `scram: false`, `appPasswords: false`, `groups: true`.
It also returns `close()`.

## What it does

- `lookup(login)`: `userFilter` with `{login}` (lower-cased, RFC 4515-escaped). Exactly one match, or null.
- `principal(id)`: reads the entry behind an id, under `principalFilter` only.
- `resolveAddress(address)`: `resolveAddress()` from `resolve.ts` over an LDAP `ResolveSource`, so subaddresses,
  catch-alls and group expansion behave as in the SQL directory. `byEmail` uses `addressFilter` with `{address}`;
  `alias()` always answers null.
- `domain(name)`: from the configured `domains` list. Every domain is `local`; `catchAll` is a login looked up on use.
- `verifyPassword(id, password)`: a simple bind as the entry's DN on a new connection, closed afterwards. The service
  connection is never rebound. `invalidCredentials` (49) is `{ ok: false }`; any other failure throws
  `DirectoryError('DIRECTORY_UNAVAILABLE')` (temporary, so 4xx).
- Users become `individual` principals; entries with any `members` attribute value (`member`, `uniqueMember`) become
  `group` principals. Member DNs resolve to ids; missing members are dropped. `memberOf` comes from `groupFilter`
  with `{dn}`.
- `disabled`: the entry matches `disabledFilter`, checked with a base-scope search on the entry.

## Decisions

| Decision | Why | Alternative | How to change |
| --- | --- | --- | --- |
| Principal id `ldap:<entryUUID>`; `ldap:<DN>` when the entry has none or `attributes.id` is null | entryUUID (RFC 4530) survives renames and moves; a DN does not | DN only | `attributes: { id: null }` or another stable attribute (its values must not contain `=`) |
| Account id `ldap-` + first 32 hex of SHA-256(principal id) (`ldapAccountId`) | stable while the principal id is, store-safe characters, bounded length | the raw UUID | change `ldapAccountId`; existing mailboxes then need a migration |
| One service-bound client, reconnected on the next call after it loses its socket or bind | `ldapts` multiplexes operations on one connection; a pool adds nothing at RCPT rates | a pool | replace `#service()` |
| A separate connection per password check | rebinding the service connection would make concurrent searches run as the user | rebind + rebind back | none intended |
| An empty password is refused before any bind | RFC 4513 §5.1.2: it is an unauthenticated bind, which succeeds | let the server refuse | none intended |
| Ids, member DNs and password checks only reach entries matching `principalFilter` | `principal('ldap:cn=admin,…')` must not read or bind the server's admin entry | trust ids | `principalFilter` |
| An ambiguous login or address is null | two entries for one login must not let either log in | the first match | tighten `userFilter`/`addressFilter` |
| `disabledFilter` (default `(nsAccountLock=TRUE)`) is evaluated by the server | one filter works for any schema (`pwdAccountLockedTime=*`, `employeeType=disabled`, …); an undefined attribute matches nothing (RFC 4511 §4.5.1.7), so the default is harmless elsewhere | read one attribute | set `disabledFilter`, or null to skip the extra search |
| Domains are config, all `local` | LDAP rarely holds mail domains | a domain search | — |
| TTL cache (60 s, 10 000 entries, oldest evicted) over hits and misses; failures and password checks are never cached | RCPT bursts for one address and unknown addresses would each cost a search | no cache | `cacheTtlMs`, `cacheSize`, `now` (injectable clock) |
| Filters are checked with `ldapts`' `FilterParser` at creation (`DIRECTORY_INVALID`) | a typo fails at boot, not at the first RCPT | fail at use | — |
| StartTLS passes `tlsOptions` only to `startTLS()` (copied) | `ldapts` treats constructor `tlsOptions` as implicit TLS even on `ldap://`, and writes the socket into the options of `startTLS()` | — | — |

## Config example

```ts
const directory = createLdapDirectory({
  url: 'ldap://ldap.example.com',
  startTls: true,
  tlsOptions: { ca: [fs.readFileSync('/etc/ssl/ldap-ca.pem')] },
  bindDn: 'cn=haraka,ou=services,dc=example,dc=com',
  bindPassword: process.env.LDAP_PASSWORD,
  baseDn: 'dc=example,dc=com',
  domains: ['example.com', { name: 'example.net', catchAll: 'postmaster' }],
  disabledFilter: '(pwdAccountLockedTime=*)',
  attributes: { emails: ['mail', 'mailLocalAddress'] },
  timeoutMs: 5000,
})
```

Defaults are in `LDAP_DEFAULTS`: `userFilter` `(&(objectClass=inetOrgPerson)(|(uid={login})(mail={login})))`,
attributes `uid`/`cn` (name), `mail` + `mailAlternateAddress` (emails), `displayName`/`cn`, `member`/`uniqueMember`.

## Tests

`packages/services/auth/test/ldap.test.ts` runs against `osixia/openldap:1.5.0` (OpenLDAP 2.4.57) as a black-box container
(`conformance/auth/ldap.ts`): named `haraka-v4-s-auth-ldap-<random>`, bound to 127.0.0.1 on Docker-chosen ports, seeded with the image's `ldapadd` from `conformance/auth/ldap/schema.ldif` (a test-only schema adding
`mailAlternateAddress`, `nsAccountLock` and the auxiliary class `harakaMailUser`, OIDs under the RFC 5612 documentation
arc) and `seed.ldif` (four users, one disabled, one with an invalid address, a `groupOfNames` nesting a
`groupOfUniqueNames` with a dangling member). The container is removed in `after()`. StartTLS and ldaps use the
image's self-signed certificate. `docker pause` simulates a stalled server. `startOpenLdap`'s failure paths run on
fake `docker` scripts. The injection test shows an unescaped `*)(uid=*` matches every user and the escaped one matches
none. `bitnami/openldap:latest` no longer resolves on Docker Hub.

```sh
node --test --experimental-test-coverage --test-coverage-include='packages/services/auth/src/directory/ldap.ts' packages/services/auth/test/ldap*.test.ts
```

Coverage: 100% lines, branches and functions for `ldap.ts` and `conformance/auth/ldap.ts`. Needs Docker.

Sources: RFC 4511, 4512, 4513, 4515, 4517, 4519, 4530, 5612; `ldapts` (MIT) types and client source. No server
source was read.

## Gaps

- No SCRAM, app passwords, TOTP or admin writes (LDAP is read-only here).
- No tenants, quotas or roles from LDAP; `tenant` is always null.
- No alias or forwarding entries (`mailForwardingAddress` and the like); alternate addresses cover most aliasing.
- No domain aliases or relay domains in the `domains` list.
- No SASL binds (EXTERNAL, GSSAPI) for the service account, and no referral chasing.
- One server URL; no failover list.
- `memberOf` costs one subtree search per principal read (cached); a `memberOf` overlay attribute is not used.
- `createLdapDirectory` is not exported from `packages/services/auth/src/index.ts` yet.
