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

## s-server (`packages/haraka`)

- Compose `authServiceFactory` from `@haraka/auth`. It provides `saslServiceRef`, `directoryServiceRef`,
  `webAuthServiceRef`, `authFailureSinkRef` and `banServiceRef` (from `@haraka/ban`), and mounts `/auth`,
  `/api/v1/directory`, `/api/v1/me`, `/api/v1/bans` (all `auth: 'none'`; each verifies the request itself).
- `HttpMount.handle(request, signal)` has no client address. Please pass a third argument
  `{ ip, secure, sessionId }` (`ClientInfo` in `@haraka/auth`): auth uses `ip` for auto-ban and `secure` to refuse
  HTTP Basic over plain HTTP. Without it, HTTP auth failures count per account only.
- Listeners (SMTP, HTTP) call `services.get(banServiceRef).isBanned(remoteIp, signal)` at connect and refuse a
  banned client (SMTP `421 4.7.0`).
- If the server provides a `kvServiceRef` (Redis), provide it before the auth factory runs: auth uses it for
  sessions and ban counters (`[kv] backend = auto`).

## s-imap (POP3, ManageSieve too)

- `SaslContext`: set `sessionId` (log ids) and, for SCRAM-SHA-256-PLUS with TLS 1.2, `tlsServerEndPoint:
  tlsServerEndPoint(serverCert)` (an `X509Certificate`); TLS 1.3 uses `TlsInfo.exportChannelBinding()`.
- `SaslStep` `success` may carry `data` (SCRAM's `v=`): IMAP sends it in the tagged OK's continuation per RFC 9051
  §6.2.2 (or as a `+` continuation the client answers with an empty line).
- Call `isBanned` at connect (`* BYE`).

## s-jmap, s-webmail, s-admin

- `services.get(webAuthServiceRef).verifyRequest(request, info, signal)` → `{ ok: true, identity, principal, via,
  session }` or `{ ok: false, response }` (return the response as is).
- The webmail logs in with `POST /auth/login` `{ username, password, totp? }` (JSON, same origin), keeps the
  returned `csrfToken`, and sends it as `X-CSRF-Token` on every POST/PUT/PATCH/DELETE. `401 { type: 'totp-required' }`
  means ask for the code and resend with `totp`.
