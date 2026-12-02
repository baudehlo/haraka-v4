# sec-auth2: decisions

Each row: the decision, why, the main alternative, how to change it.

| # | Decision | Why | Alternative | How to change |
| --- | --- | --- | --- | --- |
| SB1 | One credential generation per principal (KV `auth:generation:<id>`, no TTL) is what web sessions, OAuth grants and protocol logins check | One source of truth; the CLI and other nodes reach it through the same KV | Delete grants and sessions one by one (needs indexes, misses other processes) | `SessionStore.revokeAll`, `Credentials.changed` |
| SB2 | A password, second-factor, disable or delete change ends web sessions (but the caller's), OAuth grants and password/token logins; app passwords stay | Owner's decision: app passwords are separate user-managed credentials | Also end app passwords (Google's behaviour) | `Credentials.changed`: revoke them for more kinds |
| SB3 | The session that made the change keeps its token (moved to the new generation) | Its push channels stay open; a password change is not a privilege change | Rotate the token (the old behaviour) | `SessionStore.revokeAll(keep)` |
| SB4 | Sign out everywhere ends every session including the caller's, every grant and every app password; the password stays | "Everywhere" with a lost device in mind | Keep the caller's session | `Credentials.changed('sign-out-everywhere')` |
| SB5 | Revoking one app password ends only what it opened (tokens made from it, its IMAP logins, its cached Basic) | Precise: other devices are unaffected | Bump the generation (signs out every web session) | `WebSession.credentialId`, `Authenticator.current` |
| SB6 | Enrolling TOTP counts as a credential change; adding a passkey does not | Sessions made before the second factor did not pass it; adding a passkey weakens nothing | Count every factor change | `web-auth.ts #totp`, `#webauthn` |
| SB7 | Long sessions re-check on in-process events and every 60 s; IMAP answers `BYE [EXPIRED]`, WebSocket closes 1008 | Events are instant in one process; the interval covers cluster nodes and the CLI without a pub/sub service | A shared pub/sub (core `PubSub` has no implementation yet) | `recheckMs` (IMAP `SessionDeps`, JMAP options) |
| SB8 | `http.ini trusted_proxies` (empty) plus `proxy_header` (x-forwarded-for, or forwarded) | A proxy sets one header and passes the other through from the client, so reading both is spoofable; X-Forwarded-For is what nginx, HAProxy, Caddy and Traefik set by default | Read both (spoofable), or Forwarded only (few proxies set it) | `packages/kernel/haraka/src/client-address.ts` |
| SB9 | Proxy headers right to left, one hop per trusted proxy; stop at a malformed hop | RFC 7239 §5.2; the client controls everything left of its own entry | Leftmost entry (spoofable) | `clientAddress` |
| SB10 | The LDAP decoy binds a random non-existent DN under `base_dn` after the same searches, cached per login | Same operations at the server for known and unknown logins, without touching a real entry's lockout counter | A configured decoy entry (needs an operator to create it) | `LdapDirectory.decoyPassword` |
