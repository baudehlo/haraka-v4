# sec-auth: decisions

Each row: the decision, why, the main alternative, how to change it.

| # | Decision | Why | Alternative | How to change |
| --- | --- | --- | --- | --- |
| SA1 | A tenant admin's new addresses, login names with a domain and members must be its tenant's; values an operator already set stay | Addresses decide whose mail is whose; the alias rule (`#domainFor`) already did this | Check every value, also unchanged ones (blocks editing a principal an operator gave a foreign alias) | `AdminApi.#checkPrincipalInput` |
| SA2 | No principal's name may equal another principal's address (and the reverse), for every caller | `lookup` tries names first; one login must name one principal | Look up addresses first (changes which principal existing ambiguous data names) | `SqlDirectory.upsertPrincipal` |
| SA3 | An OAuth resource must be on the origin the authorization request reached, or the configured issuer's | RFC 8707 audience; MCP's token passthrough rule. One check where audience is assigned | Also require `mcp.ini public_url` | `OAuthServer.#resource` |
| SA4 | `verifyRequest` refuses app-password identities unless the caller passes `{ appPasswords: true }`; JMAP, DAV, `/auth/session` and `/auth/logout` do | Safe by default: a new route cannot accept a device credential by accident | A per-route deny list | `WebAuth.verifyRequest`; opt a mount in |
| SA5 | Session tokens made from an app password are not SASL bearer tokens | They would escape the app password's protocol scopes; the app password itself works on those protocols | Store the scopes in the session and check them | `SessionStore.verifier` |
| SA6 | HTTP Basic needs a peer IP and TLS, or a loopback peer | Without the IP auto-ban cannot count guesses; loopback covers a same-host TLS proxy and development | Refuse plain HTTP from loopback too (breaks dev and proxied installs) | `passwordPeer` in `web-auth.ts` |
| SA7 | Cookie requests with an `Upgrade` header need a same-origin Origin | WebSocket handshakes are GETs that open read-write channels; browsers always send Origin there | A CSRF token in the WebSocket URL | `WebAuth.#verify` |
| SA8 | Without `[admin] token`, a loopback peer is operator only if the request has no Forwarded/X-Forwarded-*/X-Real-IP/Via header; the token is compared in constant time | A same-host reverse proxy makes every client loopback; the CLI and dev keep working without a token | A generated token file the CLI reads (requests.md R1) | `authorize` in `create-server.ts` |
| SA9 | `[oidc] audience` is required with an issuer (boot error) | Any token the IdP issued to another app would otherwise open mailboxes | A warning only | `createOidcVerifier`, `createAuthService` |
| SA10 | An unusable login spends a decoy scrypt verify; `disabled` only after the credential checked out | RFC 4422 §9 / RFC 5802 §9: no account oracle; the decoy runs at the directory's own cost | A fixed sleep (does not track the configured cost) | `DirectoryBackend.decoyPassword`, `Authenticator` |
| SA11 | Passkey sign-in options never list credentials by username; new passkeys are registered discoverable (`residentKey: required`) | The list told anyone which accounts exist and have passkeys | Decoy credential ids for unknown names (counts still leak) | `WebAuth.#webauthn` |
