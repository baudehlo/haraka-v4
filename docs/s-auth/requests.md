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

## s-server (`packages/haraka`)

- Compose `authServiceFactory` from `@haraka/auth`. It provides `saslServiceRef`, `directoryServiceRef`,
  `webAuthServiceRef`, `authFailureSinkRef` and `banServiceRef` (from `@haraka/ban`), and mounts `/auth`,
  `/api/v1/directory`, `/api/v1/me`, `/api/v1/bans` (all `auth: 'none'`; each verifies the request itself).
- `HttpMount.handle(request, signal)` has no client address. Please pass a third argument
  `{ ip, secure, sessionId }` (`ClientInfo` in `@haraka/auth`): auth uses `ip` for auto-ban and `secure` to refuse
  HTTP Basic over plain HTTP. Without it, HTTP auth failures count per account only.
- Listeners (SMTP, HTTP) call `services.get(banServiceRef).isBanned(remoteIp, signal)` at connect and refuse a
  banned client. Until then SMTP can list the plugin `@haraka/auth/ban-plugin` (`auth_ban`, a `connect` hook,
  tested through `createServer`) in config/plugins.
- SMTP AUTH drops `SaslStep` success `data`: SCRAM's server-final (`v=…`) never reaches the client
  (`packages/haraka/src/smtp/session.ts` sends 235 at once). RFC 4954 §4: send the data as a `334` challenge, wait
  for the client's empty line, then `235`. Strict SCRAM clients refuse a 235 without `v=`.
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
  runs as `node packages/auth/src/cli.ts -c <dir> <command>`.
- If the server provides a `kvServiceRef` (Redis), provide it before the auth factory runs: auth uses it for
  sessions and ban counters (`[kv] backend = auto`).

## s-imap (POP3, ManageSieve too)

- `SaslContext`: set `sessionId` (log ids) and, for SCRAM-SHA-256-PLUS with TLS 1.2, `tlsServerEndPoint:
  tlsServerEndPoint(serverCert)` (an `X509Certificate`); TLS 1.3 uses `TlsInfo.exportChannelBinding()`.
- `SaslStep` `success` may carry `data` (SCRAM's `v=`): IMAP sends it in the tagged OK's continuation per RFC 9051
  §6.2.2 (or as a `+` continuation the client answers with an empty line).
- Call `isBanned` at connect (`* BYE`); `imap_connect` is declared but no session fires it yet, so the ban plugin
  cannot cover IMAP.

## s-jmap, s-webmail, s-admin

- Passkeys: `/auth/webauthn/*` (docs/s-auth/api.md) for a "Sign in with a passkey" button and a passkey list under
  settings (credentials of kind `webauthn` in `/api/v1/me/credentials`).

- `services.get(webAuthServiceRef).verifyRequest(request, info, signal)` → `{ ok: true, identity, principal, via,
  session }` or `{ ok: false, response }` (return the response as is).
- The webmail logs in with `POST /auth/login` `{ username, password, totp? }` (JSON, same origin), keeps the
  returned `csrfToken`, and sends it as `X-CSRF-Token` on every POST/PUT/PATCH/DELETE. `401 { type: 'totp-required' }`
  means ask for the code and resend with `totp`.
