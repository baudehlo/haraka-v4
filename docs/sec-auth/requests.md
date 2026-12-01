# sec-auth: requests to other owners

| # | To | Request |
| --- | --- | --- |
| R2 | root CHANGELOG.md | Add: `fix(auth): tenant admins stay inside their tenant`, `fix(auth): bind OAuth tokens to this server's resources`, `fix(auth): app passwords cannot manage the account`, `fix(auth): count JMAP Basic failures by client IP`, `fix(auth): refuse cross-origin cookie WebSockets`, `fix(haraka): operator routes always need a token`, `fix(auth): require an OIDC audience`, `fix(auth): no account oracles in auth answers`, `fix(auth): cap and cache client metadata fetches`, `fix(auth): replayed OAuth tokens end the grant`, `fix(jmap,dav): directory Basic through the Authenticator` |
| R3 | s-jmap, s-dav | `verifyRequest` now takes `{ appPasswords: true }` from your services (done in this branch), and JMAP's `Authenticator` takes the HTTP client as a third argument. |
