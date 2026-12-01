# sec-auth: requests to other owners

| # | To | Request |
| --- | --- | --- |
| R1 | s-server (`packages/haraka`) | Local operator access without `[admin] token` trusts loopback minus proxy headers (FINDINGS A6). A complete fix: generate a token at first start into a 0600 file under the install root and have the CLI read it, then drop the loopback rule. |
| R2 | root CHANGELOG.md | Add: `fix(auth): tenant admins stay inside their tenant`, `fix(auth): bind OAuth tokens to this server's resources`, `fix(auth): app passwords cannot manage the account`, `fix(auth): count JMAP Basic failures by client IP`, `fix(auth): refuse cross-origin cookie WebSockets`, `fix(haraka): proxied loopback is not an operator`, `fix(auth): require an OIDC audience`, `fix(auth): no account oracles in auth answers`, `fix(auth): fetch client metadata from public hosts only`, `fix(auth): replayed OAuth tokens end the grant`, `fix(jmap,dav): directory Basic through the Authenticator` |
| R4 | s-outbound, s-admin | MTA-STS policy fetch and the DNS doctor fetch URLs whose host remote DNS or a user picks; `publicFetch` / `isPublicAddress` from `@haraka/auth` give the public-address, pinned, capped GET (FINDINGS A9). |
| R3 | s-jmap, s-dav | `verifyRequest` now takes `{ appPasswords: true }` from your services (done in this branch), and JMAP's `Authenticator` takes the HTTP client as a third argument. |
