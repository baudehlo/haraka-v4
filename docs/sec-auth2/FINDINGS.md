# sec-auth2: findings

Three owner-approved follow-ups from sec-auth's open items (docs/sec-auth/FINDINGS.md "Checked and found sound",
A4 and A8 residuals; sec-access SA6 residual). Method as sec-auth: threat model, code reading, black-box probes
against `createServer` (port 0), a failing test per finding, then one fix at the place the rule belongs, with a test
for every site.

Clean-room: read only RFCs (4422, 4511, 4513, 5530, 6455, 6749, 7239, 9700) and this repo's code.

## Threat model

| Attacker | Wants | Reaches |
| --- | --- | --- |
| Holder of a stolen password, session, OAuth token or device | to keep access after the owner changes the password or signs out | web sessions, OAuth grants, open IMAP/JMAP push channels, cached HTTP Basic |
| Unauthenticated internet client behind or beside a reverse proxy | to escape auto-ban and rate limits, or get someone else banned | `X-Forwarded-For` / `Forwarded` headers |
| Unauthenticated client against an LDAP directory | to learn which accounts exist | answer timing of every password login |

## Findings

| Id | Severity | Class | Status |
| --- | --- | --- | --- |
| C1 | Medium | A credential change leaves what the old credentials opened alive | Fixed |
| P1 | Medium (behind a proxy) | No trusted client address for HTTP behind a reverse proxy | Fixed |
| L1 | Low | LDAP account oracle by timing | Fixed |

### C1. A credential change left the old credentials' sessions alive (Medium)

- **Attack.** Someone has the user's password (phished, reused) or a device. The user notices and changes the
  password. Before: the change ended web sessions (generation bump) but not OAuth grants (an MCP client the attacker
  connected kept full mail access for the refresh lifetime, 30 days), not IMAP/JMAP push sessions already open (an
  IDLE connection lasts for days), not a cached HTTP Basic login (60 s). Enrolling TOTP or removing a passkey ended
  nothing. Revoking one app password left the bearer tokens made from it (`/auth/token`, valid for the session
  lifetime) and IMAP sessions logged in with it. There was no "sign out everywhere". Admin password resets, disables
  and deletes ended web sessions only; the CLI (`user passwd`, `user disable`, `user del`) ended nothing.
  AV:N/PR:L (a stolen credential)/UI:N, C:H/I:H for the remaining lifetime.
- **Root cause.** Each site called `SessionStore.revokeAll` itself (or forgot); grants, protocol logins and push
  channels had no notion of a credential change.
- **Fix (class: one path for every credential change).** `Credentials.changed(principal, change, { keep })` in
  `@haraka/auth` (`credentials.ts`). Every credential change calls it after storing the change. It starts a new
  credential generation (except for `app-password`), revokes every app password for `sign-out-everywhere`, logs a
  notice and tells in-process listeners. The generation is the one source every login type checks:
  - Web sessions: `SessionStore.get` (as before). The session that made the change (`keep`) moves to the new
    generation and keeps its token; sessions made from an app password carry its id and last as long as it.
  - OAuth grants carry the generation at consent; `OAuthServer.#grant`, which every token, refresh, list and revoke
    reads, drops a stale grant.
  - Protocol logins (IMAP, SMTP, HTTP Basic cache): `Authenticator.succeed` records what the login rests on (the
    generation, the app password id, or the token's own check); `Authenticator.current(identity)` answers whether it
    still holds. `SaslService.holds` exposes it.
  - Long sessions re-check: IMAP (every state, IDLE included) on each in-process change of its principal and every
    60 s (`* BYE [EXPIRED]`, RFC 5530); JMAP EventSource and WebSocket re-run their request's authentication the same
    way (stream ends; WebSocket close 1008). The 60 s re-check covers other processes and the CLI.
- **Sites (audit table).** Every row has a test in `packages/services/auth/test/credentials-changed.test.ts` unless named.

  | Site | Change | Keeps |
  | --- | --- | --- |
  | `POST /auth/password` | password | the caller's session |
  | `POST /auth/totp/confirm` | second-factor | the caller's session |
  | `POST /auth/totp/disable` | second-factor | the caller's session |
  | `DELETE /api/v1/me/credentials/<passkey>` | second-factor | the caller's session |
  | `DELETE /api/v1/me/credentials/<app password>` | app-password | everything else |
  | `PUT /api/v1/directory/principals/:id/password` | password | the caller's session if it is its own account |
  | `PATCH /api/v1/directory/principals/:id` (disable) | disabled | nothing of the account |
  | `DELETE /api/v1/directory/principals/:id` | deleted | nothing |
  | `DELETE /api/v1/directory/principals/:id/credentials/:c` | by kind | as above |
  | `POST /api/v1/directory/principals/:id/sign-out-everywhere` (new) | sign-out-everywhere | nothing |
  | `POST /auth/sign-out-everywhere` (new) | sign-out-everywhere | nothing (clears the cookie) |
  | CLI `user passwd`, `user disable`, `user del`, `user sign-out-everywhere` (new) | as named | — (`cli.test.ts`) |
  | OAuth grants | any but app-password | — (`oauth.test.ts`) |
  | IMAP IDLE, JMAP EventSource, JMAP WebSocket | — | (`credentials-live.test.ts`, incl. a change made in another process) |

  UI: webmail Settings → "Sign out everywhere"; admin UI My account and the account page (operators, tenant admins).
- **Residual.** A change made in another process (cluster node, CLI) reaches open IMAP/JMAP channels within 60 s;
  web requests, grants and new logins see it at once. With `auth.ini [kv] backend = memory` the CLI cannot reach a
  running server's sessions (it says so). POP3, SMTP and ManageSieve sessions are not re-checked (short-lived). LDAP
  password changes made in LDAP itself are not seen (no change event), except by new logins. An OIDC token login
  ends on a local credential change too (conservative). A KV outage while reading the generation at login counts as
  a change (the session must log in again).

### P1. No trusted client address behind a reverse proxy (Medium when proxied)

- **Attack / impact.** Behind a reverse proxy every HTTP client had the proxy's address. On the same host that is
  127.0.0.1, which the default ban allowlist exempts: no auto-ban, the per-address OAuth registration budget was
  one shared budget (one client exhausts it for all), and logs and the access log named the proxy. Reading
  `X-Forwarded-For` naively would let any client choose its address (escape bans, get others banned). AV:N/PR:N,
  C:L/A:L.
- **Fix (class: one client address for HTTP).** `http.ini [main] trusted_proxies` (CIDRs, empty by default) and
  `proxy_header` (`x-forwarded-for`, default, with `X-Forwarded-Proto`; or `forwarded`, RFC 7239).
  `clientAddress()` in `packages/kernel/haraka/src/client-address.ts` is the one place: the socket peer, unless it is a
  trusted proxy; then the header is read right to left, one hop per trusted proxy, and the first untrusted address is
  the client (entries a client wrote itself sit left of it and are never reached). A malformed or obfuscated hop
  stops at the last trusted proxy. `secure` is the scheme the proxy that met the client reports. Only the configured
  header is read: a proxy that sets one passes the other through from the client. The listener computes it once per
  request and per upgrade and hands it to: the operator check (`authorize`), every mount (`HttpClient`: auth
  throttling and bans, Basic's TLS rule, OAuth DCR budget, DAV), the request URL's scheme (Origin checks), the access
  log and JMAP's WebSocket upgrade.
- **Sites.** `startHttp` (requests and upgrades), `create-server.ts` `authorize`, `jmap` `upgrade`. The per-address
  connection cap (`max_connections_per_ip`, sec-input) counts sockets, so it exempts trusted proxies (`isTrustedProxy`):
  a proxy carries many clients, whose addresses auth throttling and bans count. MCP rate limits
  are keyed by OAuth grant, not address: nothing to change.
- **Tests.** `packages/kernel/haraka/test/trusted-proxies.test.ts`: no setting (headers ignored), untrusted peer, spoofed
  left entries, chains, an untrusted hop inside a chain, malformed and hidden hops, port forms, IPv6 and mapped
  peers, X-Forwarded-Proto alignment, Forwarded, header choice; a composed server where guesses ban the named client
  and not the proxy, a prepended address does not escape the ban, the access log shows the client.
- **Residual.** Host is taken from `Host` (not `X-Forwarded-Host`); a proxy must pass it through. A trusted proxy that
  does not overwrite `X-Forwarded-Proto` lets its client claim https (it only affects that client's own requests).

### L1. LDAP account oracle by timing (Low)

- **Attack.** A8's residual: an unknown LDAP login cost one search, a known one four searches and a bind on a fresh
  connection (connect, StartTLS, bind, unbind). AV:N/PR:N, C:L.
- **Fix (class: an unusable login spends what a usable one does, A8/SA10).** `LdapDirectory.decoyPassword(login,
  password)` runs the searches `#toPrincipal` and `#entryById` make (cached per login, as theirs are) and a bind on a
  fresh connection, for a random DN under `base_dn` that no entry has (the server answers invalidCredentials). An
  empty password binds nothing, as for a known login. `DirectoryBackend.decoyPassword` now takes the login, so the
  routed directory runs the decoy at the backend the login's domain routes to (before, always the internal one).
- **Tests.** `packages/services/auth/test/ldap-decoy.test.ts` with a fake LDAP server (`test/fake-ldap.ts`, RFC 4511 BER) that
  counts connections, binds, searches and unbinds: equal for a wrong password on a known login, an unknown login and
  an unknown address, cold and warm caches, with and without the disabled filter, empty passwords. `routed.test.ts`
  for the routing.
- **Residual.** The server itself may answer a bind for a missing DN faster than a password compare (microseconds
  for OpenLDAP's hashes; the network dominates). Logins that name a group still differ.

## Checked and found sound

| Area | Why it holds |
| --- | --- |
| App passwords across a password change | Separate, listed, user-revocable credentials: kept (owner's decision); sign out everywhere revokes them |
| Session token rotation on password change | The changing session keeps its token: a password change is no privilege change, and rotating it would close its own push channels |
| Ban/allowlist with a trusted proxy | The proxy's own address is never the client once trusted; an all-trusted chain yields the leftmost (internal) address |
