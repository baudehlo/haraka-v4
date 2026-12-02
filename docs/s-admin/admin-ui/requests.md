# admin-ui: requests to other owners

## R1 — s-server: accept the s-auth session on the core `/api/v1` operator routes

`/api/v1/queue*`, `/api/v1/explain/:id` (and `/api/v1/readyz`, `/api/v1/metrics` when they stop being open probes)
are an `operator` mount: `Authorization: Bearer <http.ini [admin] token>`, or a loopback peer when no token is set.
They refuse the s-auth cookie session, so a browser admin UI works only from loopback on an install without a token.

Ask: in `authorize()` (packages/kernel/haraka/src/create-server.ts), when `webAuthServiceRef` is provided, also accept a
request that `verifyRequest()` passes (cookie + `X-CSRF-Token` on unsafe methods, or Bearer) and whose principal has
the `operator` role. The UI already sends the cookie and the CSRF header on every call; on 401 it shows
"operator-required" and stays signed in (DECISIONS A8). Test: `test/clients.test.ts` "with an http.ini admin token…".

## R2 — s-server (examples/**): wire `/admin` into examples/suite

`examples/suite/config/services` should list, after the directory:

```
store
@haraka/auth
@haraka/autoconfig
@haraka/onboard
smtp
deliver
outbound
@haraka/jmap
@haraka/webmail
@haraka/admin-ui
```

and `examples/suite/config/auth.ini` needs a bootstrap operator so there is a first login:

```ini
[directory]
path=../../.work/suite/directory.sqlite

[bootstrap]
operator=admin@suite.test
password=admin-dev-password
accounts=accounts.json
```

`admin.ini` is optional (defaults: title `Haraka Admin`, `/auth`, `/api/v1`, the package's `ui-dist`, built at
start). `onboard.ini [main] ipv4=127.0.0.1` makes the DNS records concrete for the dev suite. The admin UI is then
at http://127.0.0.1:21080/admin/. `./dev-directory.ts` is replaced by `@haraka/auth` (its comment says so).

## R3 — root: scripts

- `"e2e:admin": "npm run e2e -w @haraka/admin-ui"` beside `e2e:webmail`.
- `npm run build` (tools/build.ts) does not build `ui-dist`; the service builds it at start in a checkout (webmail
  D15). A published package needs `npm run build:ui -w @haraka/admin-ui` in the release step, as for the webmail.

## R4 — s-webmail / shared: extract the static file server

`packages/services/admin-ui/src/static.ts` and `src/build.ts` are copies of the webmail's (DECISIONS A2). A small
`@haraka/web-static` (asset loading, ETag, brotli/gzip, path checks, the esbuild call) would remove the copy.

## R5 — s-server / s-outbound: metrics the dashboard cannot show yet

`/api/v1/metrics` exports sessions, transactions by outcome, decisions and plugin errors. The dashboard shows
"Messages out: not exported yet". Ask: outbound counters (`haraka_outbound_attempts_total{outcome}`: delivered,
deferred, bounced) and a queue gauge (`haraka_queue_items{class}`), so the dashboard can read them without the
operator-only queue route.

## R6 — s-auth: small API gaps seen from the UI

- `PUT /api/v1/bans/:target` with an allow-listed or malformed target throws `BAN_TARGET` past the problem mapping,
  so the listener answers `500 internal error`. Ask: map it to `400 invalid-request`.
- `GET /auth/session` carries no `roles`; the UI makes one extra `GET /api/v1/me` after sign-in (DECISIONS A6).
- Account locks are not listed by `GET /api/v1/bans`; the UI offers "unlock by username" only.

## CHANGELOG lines (for the merge)

- feat(admin-ui): operator and tenant admin SPA at /admin
- feat(admin-ui): domain onboarding wizard with DNS check
- feat(admin-ui): DKIM rotation, certificates, queue, bans
- feat(admin-ui): self-service password, app passwords, TOTP
- feat(admin-ui): passkey sign-in and management
