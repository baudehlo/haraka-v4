# s-auth: STATUS

Branch `s-auth`. The SASL service, the directory (SQLite, Postgres, LDAP), web session auth, the directory admin API
and auto-ban (`@haraka/ban`), exported as `authServiceFactory`. Decisions: [DECISIONS.md](DECISIONS.md); ban:
[ban.md](ban.md); LDAP: [ldap.md](ldap.md); requests to other owners: [requests.md](requests.md); the HTTP API: [api.md](api.md).

Sources read: RFC 4422, 4616, 4954, 5802, 5929, 7613/8265, 7628, 7677, 9266, 5233, 4226, 6238, 6265bis, 9457, 4515,
draft-murchison-sasl-login, Google's XOAUTH2 description, jose (MIT) docs. No GPL/AGPL source was opened.

## Done

| Part | Where | Tests |
| --- | --- | --- |
| scrypt PHC hashes, OpaqueString normalisation, rehash on new parameters | `src/password.ts` | `test/password-totp.test.ts` |
| PLAIN, LOGIN, SCRAM-SHA-256, SCRAM-SHA-256-PLUS (tls-exporter, tls-server-end-point), OAUTHBEARER, XOAUTH2, CRAM-MD5 (off by default), EXTERNAL (client certificates, opt-in) | `src/sasl/*` | `test/sasl.test.ts` (RFC 7677 vector; a client written from RFC 5802 in `test/support.ts`) |
| One `Authenticator` for every protocol: throttle, disabled, app-password scopes, TOTP rule, authzid, failure sinks | `src/sasl/authenticator.ts` | `test/sasl.test.ts` |
| OIDC JWT verifier (discovery, JWKS, iss/aud/exp, scope) | `src/oidc.ts` | `test/oidc.test.ts` (local issuer on 127.0.0.1:245xx) |
| Directory: principals (individual, group, list, shared, resource), domains (local, relay, alias, catch-all), aliases, tenants, quotas, roles, app passwords, TOTP, SCRAM keys | `src/directory/sql.ts`, `resolve.ts` | `conformance/auth/directory-kit.ts` on SQLite and on Postgres 17 (container) |
| SQLite and Postgres drivers, migrations, KV table | `src/directory/{sqlite,postgres,sql-kv}.ts` | `test/directory-{sqlite,postgres}.test.ts` |
| Web sessions: `/auth/login`, `/token`, `/logout`, `/session`, `/password`, `/totp/{setup,confirm,disable}`; cookie + Bearer + Basic; CSRF | `src/web/{web-auth,sessions,http}.ts` | `test/web.test.ts` |
| Passkeys (WebAuthn): register, passwordless sign-in; CBOR/COSE/assertion verification on node:crypto | `src/webauthn.ts`, `src/web/web-auth.ts` | `test/webauthn.test.ts` (a software authenticator: ES256, EdDSA, RS256) |
| Admin API: `/api/v1/directory/*`, `/api/v1/me/*`, `/api/v1/bans/*` with operator/tenant/user scopes | `src/web/admin.ts` | `test/admin.test.ts` |
| Read-only LDAP directory (ldapts), `[ldap]` in auth.ini; LDAP domains beside the internal directory (`routedDirectory`) | `src/directory/ldap.ts` | `test/ldap*.test.ts` (osixia/openldap container) |
| SMTP connect ban plugin (`@haraka/auth/ban-plugin`, `auth_ban`) | `src/ban-plugin.ts` | `test/server.test.ts` |
| Auto-ban, memory and Redis KV | `packages/ban` | `packages/ban/test` (Valkey container) |
| Composed by the real server (`createServer`, library mode): SMTP AUTH SCRAM, `/auth/token`, admin API | — | `test/server.test.ts` |
| Directory CLI: `node packages/auth/src/cli.ts -c <dir> user add …` (users, passwords, domains, aliases, app passwords, resolve) | `src/cli.ts` | `test/cli.test.ts` |
| Service factory (`auth.ini`, `ban.ini`), bootstrap operator and accounts file, health | `src/service.ts`, `src/config.ts` | `test/service.test.ts` (also checks it fits haraka's `ServiceFactory`) |

## Numbers

- 163 tests in `packages/auth/test` + `packages/ban/test`; coverage over `packages/auth/src`, `packages/ban/src`,
  `conformance/auth`: 99.6% lines, 97.8% branches, 97.6% functions.

## Gaps

- TOTP secrets are sealed only when `[main] secret_key` is set. Passkeys do not verify attestation statements (D36).
- No impersonation (D18); the admin audit trail is log lines only (D34).
- auth.ini changes need a restart (D31).
- Web login over plain HTTP is not refused (only Basic is, when the listener says so).

## Re-run

```sh
node --test --experimental-test-coverage --test-coverage-include='packages/auth/src/**' \
  --test-coverage-include='packages/ban/src/**' --test-coverage-include='conformance/auth/**' \
  'packages/auth/test/*.test.ts' 'packages/ban/test/*.test.ts'
```

Postgres, Valkey and OpenLDAP tests start their own containers (`haraka-v4-s-auth-*`, 127.0.0.1, OS- or Docker-chosen ports, N8)
and remove them afterwards.
