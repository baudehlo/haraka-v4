# sec-auth: findings

Security review of authentication and sessions in Haraka v4: SASL, auto-ban and enumeration, the OAuth 2.1
authorization server, web sessions, passkeys and TOTP, app passwords, the admin API and its roles, MCP authorization,
the JMAP/DAV/IMAP auth paths, secrets in logs. Method: threat model, code reading, black-box probes against
`createServer` (tests bind port 0), a failing test per finding, then one fix at the place the rule belongs.

Clean-room: read only RFCs (4422, 4616, 5802, 6265bis, 6455, 6749, 7009, 7239, 7591, 7617, 8252, 8414, 8707, 9110,
9207, 9700), the OAuth 2.1 draft, the MCP authorization spec, draft-ietf-oauth-client-id-metadata-document, and this
repo's code.

## Threat model

| Attacker | Wants | Reaches |
| --- | --- | --- |
| Unauthenticated internet client | guess passwords, find accounts, reach operator routes, phish consent | SMTP/IMAP/POP3/ManageSieve AUTH, `/auth`, `/oauth`, `/jmap`, `/dav`, `/api/v1`, `/mcp` |
| Authenticated user / app password holder | more than its credential allows: other tenants, account takeover from a device secret | the same, signed in |
| Tenant admin | another tenant's mail or logins | `/api/v1/directory` |
| Malicious web page (same-site or cross-site) | act with the victim's cookie | browser requests, WebSocket handshakes |
| Malicious MCP server / OAuth client | a token it can replay here; SSRF through the server | `/oauth/authorize`, `/oauth/register`, client ID metadata documents |
| Reverse proxy on the same host | (not an attacker) makes every client look local | `/api/v1` |

Assets: mailbox contents, the ability to send as a user, credentials (passwords, app passwords, passkeys, TOTP
secrets, tokens), the directory (who owns which address), operator control of the queue.

## Findings

Severity is CVSS-style: attack vector, privileges needed, user interaction, and impact on confidentiality and
integrity.

| Id | Severity | Class | Status |
| --- | --- | --- | --- |
| A1 | High | Tenant boundary in directory input; one login naming two principals | Fixed |
| A2 | High | OAuth token audience bound to a foreign origin (MCP token passthrough) | Fixed |
| A3 | High | Credential strength: an app password manages the account and opens the admin API | Fixed |
| A4 | Medium | HTTP password checks without the client's IP or TLS state | Fixed |
| A5 | Medium | Cross-site WebSocket hijacking of the cookie session | Fixed |
| A6 | High (behind a same-host proxy) / Low | Network position as an operator credential | Fixed |
| A7 | High (with OIDC configured) | OIDC tokens accepted for any audience | Fixed |
| A8 | Medium | Account oracles: timing, `disabled` before the password, passkey lists by username | Fixed |
| A9 | Medium | SSRF through client ID metadata document fetches | Fixed |
| A10 | Medium | OAuth single-use credentials: replays undetected; consent not bound to its session; unbounded registration | Fixed |
| A11 | Low (latent) | Login paths outside the `Authenticator` (JMAP/DAV directory fallbacks) | Fixed |

### A1. A tenant admin could claim another tenant's addresses and logins (High)

- **Attack.** A `tenant-admin` of tenant acme sends `POST /api/v1/directory/principals` with
  `emails: ["ceo@other.example"]`, or `name: "boss@other.example"`, or a group whose `members` are other tenants'
  principals. The directory only checked that each address's domain is local, not whose it is.
- **Impact.** Mail for an unclaimed address of another tenant (postmaster@, a new hire) is delivered to the attacker;
  the attacker may send as it (sender checks use the principal's addresses). A login name equal to another
  principal's address shadows it: `lookup()` tries names before addresses, so the victim's logins by address hit the
  attacker's principal (lockout, and a principal the victim's address now names). AV:N/PR:H(tenant)/S:C, C:H/I:H.
- **Root cause.** The admin API forced `tenant` on a tenant admin's input but did not check the values inside it; the
  SQL directory allowed a name and an address of two principals to be equal.
- **Fix (class).** One check for every value a tenant admin adds: `AdminApi.#checkPrincipalInput` puts every new
  address, every login name with a domain and every new member through the tenant rule (`#domainFor`, the same rule
  aliases already used; members must be the tenant's). Values an operator already set are kept. In the directory
  itself (`SqlDirectory.upsertPrincipal`, every caller including operators and the CLI): a name may not be another
  principal's address, and an address may not be another principal's name.
- **Sites.** POST and PATCH principals (emails, name, members) — the only routes that take these values; aliases
  (`#domainFor`, unchanged); domain catch-all (`#managed`, unchanged).
- **Tests.** `packages/services/auth/test/tenant-boundary.test.ts`.
- **Residual.** Bare login names (no `@`) are one namespace for all tenants: a tenant admin can take `admin` before
  an operator does (squatting, no access). Alias targets may name any address (forwarding is a feature; it delivers
  the tenant's own mail).

### A2. OAuth tokens could be bound to another origin's resource (High)

- **Attack.** MCP token passthrough / confused deputy. A malicious MCP server at `evil.example` publishes RFC 9728
  metadata naming this server as its authorization server. The user's MCP client asks this server for a token with
  `resource=https://evil.example/mcp`; the consent page shows "Haraka MCP" (the path matched `/mcp`), the user
  allows. The token is bound to `https://evil.example/mcp` and sent to evil.example, which replays it to this server
  with `Host: evil.example`: `/mcp` builds its resource URL from the Host header (no `mcp.ini public_url` by default),
  so the audience check passes. AV:N/PR:N/UI:R, C:H/I:H (the user's granted scopes).
- **Root cause.** `OAuthServer.#resource` matched only the path of the `resource` parameter.
- **Fix (class).** Audience is assigned in one place, the authorization request: a resource must be on this server
  (the origin the request reached, or the configured issuer's origin). Every token, code and grant inherits it, so the
  token endpoint, refresh and `verifyAccessToken` need no change.
- **Tests.** `packages/services/auth/test/oauth.test.ts` "binds tokens only to resources on this server" (other host, other
  scheme, other port).
- **Residual.** The issuer and `/mcp`'s resource URL still come from the Host header when `[oauth] issuer` /
  `mcp.ini public_url` are empty; set them in production (the guide already says so for proxies).

### A3. An app password could manage the account and open the admin API (High)

- **Attack.** An app password is a device secret (phone, CalDAV client) and often stored in plain text there. With it
  over HTTP Basic, or with the Bearer token `/auth/token` issues for it: create more app passwords, register a passkey
  (then sign in without password or TOTP), enrol TOTP on an account without it (locks the owner out of the web),
  list and revoke connected apps, share the mailbox (`/api/v1/accounts` routes), and, for an operator, the whole admin
  API (directory, bans, core operator routes). The token from `/auth/token` also worked as an IMAP/SMTP OAUTHBEARER
  token, outside the app password's protocol scopes. AV:N/PR:L(device secret)/S:C, C:H/I:H.
- **Root cause.** Every HTTP route accepted whatever `WebAuth.verifyRequest` accepted; the identity's credential kind
  was never checked, and the session token verifier ignored it.
- **Fix (class).** Safe by default at the one choke point: `verifyRequest` refuses an `app-password` identity (403
  `app-password-not-allowed`) unless the caller opts in with `{ appPasswords: true }`. Only the data services opt in:
  JMAP and DAV (plus `GET /auth/session` and `POST /auth/logout`, so a token can see and end itself). Every other
  route — admin API, `/api/v1/me`, sharing routes, connected apps, TOTP, passkeys, password change, onboarding, the core
  operator mounts, any future mount — refuses them without code of its own. `SessionStore.verifier()` (the SASL
  bearer path) refuses session tokens made from an app password.
- **Tests.** `packages/services/auth/test/app-password-limits.test.ts` (Basic, Bearer from `/auth/token`, an operator's app
  password, the opt-in, the SASL verifier).
- **Residual.** An app password scoped `http` still reads and changes all mail, calendars and contacts through JMAP
  and DAV: that is its purpose.

### A4. HTTP password checks ran without the client's IP or TLS state (Medium)

- **Attack.** JMAP called `verifyRequest(request)` with no client info, so HTTP Basic guesses against `/jmap` were
  recorded with an empty IP: auto-ban never banned anyone (only the per-account lock, 30 an hour, applied: a
  password spray across accounts was unlimited), and Basic was accepted over plain HTTP because `secure` was unknown.
  `adminRoutes()` and onboarding passed no info either. AV:N/PR:N, C:L (guessable passwords).
- **Root cause.** The client info was an optional parameter that most callers dropped.
- **Fix (class).** At the choke point, Basic fails closed: it needs a known peer IP and TLS, or a loopback peer (a
  same-host proxy that terminated TLS, or local development); without client info a password is never checked.
  JMAP now passes the client through (`Authenticator(request, signal, client)`, the mount's `client`, the WebSocket
  upgrade's socket), so its guesses are counted. Login and `/auth/token` were already only reachable through the auth
  mount, which always gets the client.
- **Tests.** `packages/services/auth/test/http-auth-paths.test.ts` "JMAP HTTP Basic counts failures by the client IP" (a real
  server over TLS: three bad guesses ban 127.0.0.1, then the right password is refused); `web.test.ts` Basic peers.
- **Residual.** A cached Basic success (60 s) is honoured before the ban check. Behind a same-host proxy every client
  is 127.0.0.1, which the default allowlist exempts: no IP bans there (account locks still apply); there is no trusted
  X-Forwarded-For support.

### A5. Cross-site WebSocket hijacking of the JMAP channel (Medium)

- **Attack.** `/jmap/ws` authenticates its handshake with the session cookie. The handshake is a GET, so the CSRF
  check (token + Origin for unsafe methods) never ran. SameSite=Strict keeps the cookie off cross-site requests but
  not same-site ones: a page on any sibling host of the registrable domain (`evil.example.com` next to
  `mail.example.com`, user content, another app) could open the WebSocket and run any JMAP method as the victim
  (read all mail, send). AV:N/PR:N/UI:R, C:H/I:H; needs a foothold on a same-site host.
- **Fix (class).** In `verifyRequest`: a cookie-authenticated request with an `Upgrade` header must pass the same
  Origin rule as unsafe methods (browsers always send Origin on WebSocket handshakes). It covers every present and
  future upgrade mount. JMAP's upgrade now builds the request URL with the scheme the client used, so the own origin
  matches over TLS.
- **Tests.** `http-auth-paths.test.ts` "a cross-origin page cannot open the channel; the own origin can".

### A6. A loopback peer was an operator, also behind a reverse proxy (High when proxied, else Low)

- **Attack.** With no `http.ini [admin] token` (the default), operator mounts (`/api/v1` core: queue list, delete,
  retry, suspend, explain; `/api/v1/store`) allowed any loopback peer. A reverse proxy on the same host (the guide
  mentions running behind one) connects from 127.0.0.1 for every internet client: anyone could delete queued mail and
  read envelopes. The admin token was compared with `===` (timing). AV:N/PR:N when proxied, C:L/I:H.
- **Fix (class: an address is not a credential).** Operator routes always need a token. With `[admin] token` empty,
  the daemon creates `<root>/admin.token` at first start (random 256 bits, mode 0600, written under a private name and
  linked into place so workers starting together agree) and the CLI (`haraka --explain`, v3 queue commands, `haraka
  mcp`) reads it; library mode makes one per process (`Server.adminToken`). The loopback rule is gone (also its
  interim proxy-header and loopback-Host refinements from batch 1 and sec-web). The token is compared in constant time.
- **Tests.** `packages/kernel/haraka/test/admin.test.ts` "operator routes need the admin token from every address";
  `packages/kernel/haraka/test/admin-token.test.ts` (0600, reuse, four racing processes agree, CLI lookup);
  `http-auth-paths.test.ts` "a loopback peer needs the admin token like any other".
- **Residual.** Whoever can read the install directory as the server's user is an operator (as with the config and
  the DKIM keys).

### A7. OIDC bearer tokens were accepted for any audience (High when `[oidc] issuer` is set)

- **Attack.** `[oidc] audience` was optional and empty by default, so any JWT the configured IdP signed was accepted:
  a token issued to some other application (a third-party app the user signs in to with the company IdP) could be
  replayed as OAUTHBEARER/XOAUTH2 or `Authorization: Bearer` and opened the mailbox, the admin API for operators
  included. AV:N/PR:L (any app at the IdP)/UI:R, C:H/I:H.
- **Fix (class, same rule as A2: a token is for one audience).** `createOidcVerifier` requires a non-empty audience
  (throws otherwise); `createAuthService` refuses to boot with `[oidc] issuer` and no `audience`.
- **Tests.** `oidc.test.ts` "an audience is required"; `service.test.ts` boot refusal.
- **Residual.** None in code; existing configs without `audience` must add it (boot error says so).

### A8. Account oracles for unauthenticated clients (Medium)

- **Attack.** (1) Timing: a password check for an unknown, non-individual or disabled login returned before any
  password hash (microseconds), a known login took a scrypt hash (~50 ms at the default cost). Over SMTP, IMAP, POP3,
  ManageSieve, HTTP Basic and `/auth/login` a client could list which accounts exist. (2) `disabled` was decided
  before the password: POP3 answers `-ERR [SYS/PERM] Account disabled` for any password, and SCRAM ran on decoy
  secrets but reported `disabled`. (3) `POST /auth/webauthn/login/options {username}` listed the account's passkey
  credential ids (exists / has passkeys / which ids). AV:N/PR:N, C:L; it makes password spraying and phishing
  targeted.
- **Fix (class).** In the `Authenticator`, the one place every password mechanism goes through: an unusable login
  spends `DirectoryBackend.decoyPassword` (a scrypt verify at the directory's own cost; SQL directories and the routed
  directory provide it), and `disabled` is reported only after the credential checked out (password, CRAM-MD5,
  certificate, SCRAM proof). Passkey sign-in options never depend on a username; passkeys are registered as
  discoverable credentials (`residentKey: required`).
- **Tests.** `account-oracles.test.ts` (timing medians for unknown and shared logins vs a known one; disabled
  answers for PLAIN and SCRAM); `webauthn.test.ts` options by username.
- **Residual.** LDAP has no decoy (an unknown login costs a search, a known one a search and a bind). Account locks
  (`ban.ini account_threshold`) are keyed by the typed name and apply to unknown names too, so they reveal nothing.
  A passkey registered before this change with `residentKey: preferred` on an authenticator that made it
  non-discoverable can no longer sign in; register it again.

### A9. SSRF through client ID metadata documents (Medium)

- **Attack.** `GET /oauth/authorize?client_id=https://<anything>/x.json` (no sign-in needed) makes the server fetch
  that URL. The check was on the host *name* only (`10.x`, `localhost`, `.local` …): a public-looking name that
  resolves to 127.0.0.1, 169.254.169.254 (cloud metadata) or an internal service passed, and DNS rebinding could
  answer the check and the connection differently. The body was read whole before the 64 KiB check (memory), and
  failures were not cached (one fetch per request). Blind GET only; reaches loopback-only services such as the operator
  API without a token (A6). AV:N/PR:N, C:L/I:L.
- **Fix (class: a server-side fetch of a URL an untrusted party chose).** The class fix is sec-web's
  `publicFetch` in `@haraka/core/public-net` (RFC 6890 ranges, IPv4-embedding IPv6 forms, checked in the socket's
  `lookup` so rebinding cannot pass, no redirects), which every such site uses (OAuth client metadata, Web Push,
  TLS-RPT, MTA-STS). sec-auth's part at this site: the body is read as it arrives and dropped past 64 KiB, and a miss
  is cached for 5 minutes so an unauthenticated request cannot make the server fetch on every hit.
- **Tests.** `oauth.test.ts`: the default fetcher refuses a loopback client id; a 70 KB document is refused; the miss
  cache. Address and pinning tests are core's (sec-web).

### A10. OAuth single-use credentials and consent binding (Medium)

- **Attack.** (1) A stolen refresh token (public clients have no secret) used after the client had rotated it
  failed, but nothing else happened: whoever refreshed first kept the grant. Same for an authorization code used
  twice (OAuth 2.1 §4.1.3 says to revoke what it issued). (2) The consent page's `pending` id was not bound to the
  session that saw it: anyone holding a session and its CSRF token could answer another user's pending request.
  (3) `POST /oauth/register` is unauthenticated and each client is stored for 90 days: unbounded storage growth.
  AV:N/PR:N (stolen token), I:L/A:L.
- **Fix (class: a single-use credential presented twice).** One pair in `OAuthServer`: `#used` remembers each spent
  code and refresh token (hashed, for its lifetime), `#replayed` ends the grant when one comes back (RFC 9700
  §4.14.2), so the thief's and the client's tokens both stop. The pending record carries the principal it was shown
  to; registration has a per-address budget (20/hour) and redirect URIs are capped at 2000 characters.
- **Tests.** `oauth.test.ts` "a replayed code or refresh token ends the grant", "a consent request answers only to the
  session it was shown to", "limits unauthenticated registrations per address".
- **Residual.** A legitimate client that retries a refresh after a lost response ends its own grant (the RFC 9700
  trade-off); the user connects it again.

### A11. Login paths outside the `Authenticator` (Low, latent)

- **Attack.** JMAP (`directoryAuthenticator`) and DAV (`directoryDavAuthenticator`), when composed with a directory
  but without `@haraka/auth`'s web verifier, checked Basic with `directory.lookup` + `verifyPassword` directly: shared
  accounts could log in, a TOTP-enrolled account's password worked, app-password scopes, disabled-after-password,
  control-character refusal, decoy timing and auto-ban were skipped. Not reachable in the composed server (the auth
  service provides both refs), reachable for embedders and other directory providers.
- **Fix (class: every credential check through the `Authenticator`, s-auth D32).** `directoryBasic(directory, log)`
  in `@haraka/auth` runs `Authenticator.password` with the A4 peer rule; both fallbacks use it.
- **Tests.** `directory-basic.test.ts`; the JMAP and DAV fallback tests.

### Secrets in logs (checked, sound)

`secrets-in-logs.test.ts` logs in over SMTP (PLAIN, LOGIN), IMAP (LOGIN, AUTHENTICATE PLAIN), POP3 (USER/PASS),
ManageSieve (AUTHENTICATE PLAIN) and HTTP (login, token, Basic with password and app password, bearer) with right and
wrong secrets at level `protocol` with the access log on, and finds no password, app password, token, or base64 form
of them in any line. Protocol logging writes only server output (`S:`); usernames are logged by design.

## Checked and found sound

| Area | Why it holds |
| --- | --- |
| SASL control characters | `Authenticator.refuseControls` on every mechanism and protocol (x-crlf) |
| SCRAM-SHA-256(-PLUS) | Decoy secrets for unknown users (stable salt), nonce check, channel-binding downgrade (`y` flag) refused, proof compared on HMAC output, authzid must be the same principal |
| PLAIN/LOGIN/IMAP LOGIN/POP3 PASS without TLS | refused unless `plaintext_without_tls` |
| EXTERNAL | Offered only with a verified client certificate; authzid must name the same principal |
| TOTP | Each step accepted once (`consume`); with TOTP enrolled, mail protocols take app passwords only; failures count for auto-ban |
| Web cookie | `__Host-`, HttpOnly, Secure, SameSite=Strict; CSRF token + Origin on unsafe methods; logout revokes; password change and disable bump the session generation |
| Session tokens | 256-bit, stored as SHA-256, idle and absolute expiry |
| OAuth code flow | PKCE S256 only (43-char challenge), code single use (delete-then-use), bound to client and redirect URI, 60 s; RFC 9207 `iss`; exact redirect URI match except the RFC 8252 loopback port; no redirect for unknown client or URI |
| OAuth consent page | CSP `frame-ancestors 'none'` and X-Frame-Options DENY (clickjacking), CSRF token + Origin on the POST, sensitive scopes unticked, `admin` only for operators and re-checked on every token use |
| OAuth revocation | revoking a refresh token or a grant ends its access tokens at once (grant lookup on every use); a disabled account's tokens stop |
| MCP scopes | `tools/list` and `tools/call` filter by the token's scopes; `admin` re-checked by the admin API through an in-process bearer session |
| IMAP URLAUTH | token is an HMAC with a per-mailbox key, compared in constant time; owner must be the logged-in user at GENURLAUTH |
| Admin API tenant scoping (reads) | other tenants' ids answer 404; operator principals unmanageable by tenant admins |
| Password change and admin reset | End every web session (generation bump). App passwords and OAuth grants stay: they are separate, listed credentials the user revokes under Settings (`/api/v1/me/credentials`, connected apps). Ending them too on a password change (Google's behaviour for app passwords) is a product choice left open |
| Passkeys | rpIdHash, user presence and verification (UV required), challenge single use, origin in the allowed set, signature, non-rising sign counter refused; a credential id registered twice is refused |
| TOTP guessing | every wrong code is an auth failure: auto-ban per IP and the per-account lock bound guesses |
| Login CSRF | `/auth/login` and passkey sign-in need a same-origin Origin; `/auth/token` returns its token in the body only (no CORS) |
