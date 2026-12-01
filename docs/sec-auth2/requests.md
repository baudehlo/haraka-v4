# sec-auth2: requests to other owners

| # | To | Request |
| --- | --- | --- |
| R1 | root CHANGELOG.md | Add: `fix(auth): credential changes end old sessions`, `feat(auth): sign out everywhere`, `feat(haraka): add http.ini trusted_proxies`, `fix(auth): LDAP decoy bind for unknown logins` |
| R2 | docs/guide (owner of the guide) | Under Admin: behind a reverse proxy set `http.ini [main] trusted_proxies` to the proxy's address (and `proxy_header = forwarded` if it sets RFC 7239 Forwarded), or bans and rate limits see one client. Users and operators can "Sign out everywhere" (webmail Settings, admin UI My account / account page, `haraka-auth user sign-out-everywhere`). |
