# s-auth requests (files outside s-auth's directories)

## CHANGELOG.md (root)

- feat(auth): SASL service: PLAIN, LOGIN, SCRAM-SHA-256(-PLUS)
- feat(auth): CRAM-MD5, off by default
- feat(auth): OAUTHBEARER and XOAUTH2 with OIDC JWTs
- feat(auth): directory on SQLite and Postgres
- feat(auth): read-only LDAP directory
- feat(auth): web sessions, CSRF, TOTP, app passwords
- feat(auth): directory admin API under /api/v1
- feat(ban): auto-ban per IP (/64) and account
- feat(auth): SASL EXTERNAL with client certificates
- feat(auth): audit log of admin API changes
- feat(auth): directory CLI (users, domains, aliases)
- feat(auth): passkey (WebAuthn) sign-in

## s-server (`packages/kernel/haraka`)

- Compose `authServiceFactory` from `@haraka/auth`. It provides `saslServiceRef`, `directoryServiceRef`,
  `webAuthServiceRef`, `authFailureSinkRef` and `banServiceRef` (from `@haraka/ban`), and mounts `/auth`,
  `/api/v1/directory`, `/api/v1/me`, `/api/v1/bans` (all `auth: 'none'`; each verifies the request itself).
- Done by s-server (2026-11-29): `HttpMount.handle` gets `{ ip, secure }`; the SMTP listener refuses banned
  addresses at connect; SMTP AUTH sends SASL success data as a `334` before `235`.
- `examples/suite`: replace `./dev-directory.ts` in `config/services` with `@haraka/auth` (first line) and add
  `config/auth.ini`:
  ```ini
  [bootstrap]
  accounts=config/accounts.json
  operator=admin@suite.test
  password=admin-dev-password
  ```
  The same `accounts.json` is imported into the SQLite directory (`data/directory.sqlite`) on first start. Verified
  2026-11-29 on a copy of the suite: SMTP AUTH PLAIN, SCRAM-SHA-256 and SCRAM-SHA-256-PLUS (tls-exporter) on 465;
  `/auth/login`, `/auth/token` and `/api/v1/directory/principals` on the HTTP listener.
- CLI: `haraka auth <command>` could call `runAuthCli(argv)` from `@haraka/auth` (usage in `AUTH_USAGE`); today it
  runs as `node packages/services/auth/src/cli.ts -c <dir> <command>`.
- If the server provides a `kvServiceRef` (Redis), provide it before the auth factory runs: auth uses it for
  sessions and ban counters (`[kv] backend = auto`).

## s-imap (POP3, ManageSieve too)

- `SaslContext`: set `sessionId` (log ids) and, for SCRAM-SHA-256-PLUS with TLS 1.2, `tlsServerEndPoint:
  tlsServerEndPoint(serverCert)` (an `X509Certificate`); TLS 1.3 uses `TlsInfo.exportChannelBinding()`.
- `SaslStep` `success` may carry `data` (SCRAM's `v=`): IMAP sends it in the tagged OK's continuation per RFC 9051
  §6.2.2 (or as a `+` continuation the client answers with an empty line).
- Call `isBanned` at connect (`* BYE`), as the SMTP listener does.

## s-jmap, s-webmail, s-admin

- Passkeys: `/auth/webauthn/*` (docs/s-auth/api.md) for a "Sign in with a passkey" button and a passkey list under
  settings (credentials of kind `webauthn` in `/api/v1/me/credentials`).

- `services.get(webAuthServiceRef).verifyRequest(request, info, signal)` → `{ ok: true, identity, principal, via,
  session }` or `{ ok: false, response }` (return the response as is).
- The webmail logs in with `POST /auth/login` `{ username, password, totp? }` (JSON, same origin), keeps the
  returned `csrfToken`, and sends it as `X-CSRF-Token` on every POST/PUT/PATCH/DELETE. `401 { type: 'totp-required' }`
  means ask for the code and resend with `totp`.
