# @haraka/admin-ui

The operator, tenant-admin and self-service web UI for Haraka, served at `/admin` on the shared HTTP listener. A
Preact single-page app over the admin APIs: s-auth's directory, `/me`, bans and web sessions, `@haraka/onboard`
(DNS records, DNS check, DKIM, certificates), and the server core's queue, metrics and explain routes.

Enable it with a line in `config/services` (after `@haraka/auth` and `@haraka/onboard`):

```
@haraka/admin-ui
```

Settings live in `admin.ini`:

```ini
[main]
title=Haraka Admin
auth_url=/auth        ; s-auth's sign-in endpoints
api_url=/api/v1       ; the admin API
assets=               ; the built app; empty = this package's ui-dist, built at start in a checkout

[csp]
connect=              ; extra origins the app may call
```

Who sees what: `operator` everything; `tenant-admin` its tenant's domains (read-only DNS and DKIM), accounts, groups
and aliases; every user their own password, app passwords, two-step sign-in and passkeys.

The queue, explain and (when not open) metrics routes of the server core accept only the http.ini admin token or a
loopback client for now; the UI says so when they refuse.

Development: `npm run dev -w @haraka/admin-ui` runs the real server with the UI on http://127.0.0.1:31500/admin/
(credentials printed at start). `npm run e2e -w @haraka/admin-ui` runs the Playwright suite. Decisions:
`docs/s-admin/admin-ui/DECISIONS.md`.
