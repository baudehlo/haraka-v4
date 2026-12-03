# sec-deep-core: deep adversarial audit findings

Scope: `packages/services/{auth,onboard,autoconfig}`, `packages/services/{webmail,admin-ui}/src/**`, `packages/kernel/{core,config,haraka,legacy}/**`, `packages/storage/**`.

## Summary

| ID | Severity | Class | Choke point | Status |
|---|---|---|---|---|
| SD1 | High | CSRF token bypass via `Upgrade` header on unsafe methods | `packages/services/auth/src/web/web-auth.ts` (`WebAuth.#verify`) | Fixed |
| SD2 | High | Prototype pollution in RFC 6901 JSON pointer patch / `JSPROP` | `packages/storage/groupware/src/codec/patch.ts` (`parentOf`, `setIfAbsent`, `applyPatch`) | Fixed |
| SD3 | High | HTTP request-target origin spoofing (`//evil/…` / foreign absolute URI) & port-80 open redirect | `packages/kernel/haraka/src/http.ts` (`parseRequestUrl`, reused by `packages/services/onboard/src/responder-listener.ts`) | Fixed |
| SD4 | Medium | Prototype pollution in config `merge` / `setPath` / `resolveRefs` | `packages/kernel/config/src/resolve.ts` | Fixed |
| SD5 | Medium | Webmail sanitiser crash on `<head>` attributes; CSS escape & `image-set()` remote-content bypass; `<area>` missing `rel=noopener` | `packages/services/webmail/src/sanitise.ts` (`createSanitiser`, `unescapeCss`, `imageSetHasRemote`) | Fixed |
| SD6 | Medium | Local IPC Unix sockets created world-accessible (`0o755`), unbounded IPC frame/line buffers, unvalidated RPC method dispatch | `packages/storage/store-sqlite/src/{rpc,supervisor}.ts`, `packages/storage/notify/src/{ipc,link}.ts` | Fixed |
| SD7 | Medium | SSRF guard missing IPv4-translated IPv6 range (`::ffff:0:0:0/96`) | `packages/kernel/core/src/public-net.ts` (`NON_PUBLIC_V6`) | Fixed |
| SD8 | Low/Medium | OAuth token exchange skipped `redirect_uri` check when omitted; malformed percent-encoding 500s across routes/sharing | `packages/services/auth/src/oauth/server.ts`, `packages/kernel/haraka/src/admin.ts`, `packages/services/onboard/src/routes.ts`, `packages/storage/store/src/sharing/service.ts` | Fixed |
| SD9 | Low | Unbounded response buffering before 64 KiB truncation in DNS doctor MTA-STS policy fetch | `packages/services/onboard/src/doctor.ts` (`defaultFetchPolicy`) | Fixed |

## Finding details

### SD1: `Upgrade` header bypassed `X-CSRF-Token` on unsafe HTTP methods (High)

- **Attack vector:** Any cookie-authenticated unsafe request (`POST`, `PUT`, `PATCH`, `DELETE`) carrying an `Upgrade` header (e.g. `Upgrade: websocket`) bypassed `X-CSRF-Token` verification in `WebAuth.#verify`.
- **Root cause:** `if (upgrade || !SAFE_METHODS.has(request.method))` combined WebSocket GET handshakes and unsafe HTTP methods, then skipped CSRF validation whenever `upgrade` was true (`!upgrade && !safeEqual(...)`). The separate `else if (request.headers.has('upgrade') ...)` branch below was unreachable dead code.
- **Systemic fix:** Separated unsafe-method validation (`!SAFE_METHODS.has(request.method)` unconditionally requires both same-origin and valid `X-CSRF-Token`) from safe-method WebSocket upgrades (`else if (request.headers.has('upgrade') && !this.#sameOrigin(request))`).
- **Regression test:** `packages/services/auth/test/web.test.ts` — `POST` with cookie + `Origin` + `Upgrade: websocket` and no `X-CSRF-Token` is refused with 403.

### SD2: Prototype pollution via iCalendar/vCard `JSPROP` and JSCalendar `applyPatch` (High)

- **Attack vector:** An unauthenticated external sender delivering an iMIP calendar invite (`text/calendar`) or vCard containing `JSPROP;JSPTR="__proto__/polluted":true` (or `constructor/prototype/...`), or any JSCalendar `recurrenceOverrides` patch using `__proto__`/`constructor`/`prototype` segments, polluted `Object.prototype` across the entire Node.js worker process.
- **Root cause:** `parentOf()` in `packages/storage/groupware/src/codec/patch.ts` traversed arbitrary path segments without rejecting prototype-chain keys or checking `Object.hasOwn()`, and `setIfAbsent`/`applyPatch` assigned directly onto the resolved parent.
- **Systemic fix:** Guarded the single choke point `parentOf()` (shared by both `setIfAbsent` for iCalendar/vCard `JSPROP` and `applyPatch` for JSCalendar overrides) to reject `__proto__`, `constructor`, and `prototype` in any path segment and to check `Object.hasOwn` at every traversal step and in `setIfAbsent`.
- **Regression test:** `packages/storage/groupware/test/codec-jscalendar.test.ts` — verifies both iCalendar `JSPROP` and `applyPatch` reject `__proto__` and `constructor/prototype` pointers without mutating `Object.prototype`.

### SD3: HTTP request-target origin spoofing and port-80 open redirect (High)

- **Attack vector:**
  1. Sending `POST //evil.example/auth/login` or `POST http://evil.example/auth/login` with `Host: mail.example.com` and `Origin: https://evil.example` caused `new URL(req.url, "https://mail.example.com")` to resolve `request.url` to `https://evil.example/auth/login`, spoofing `new URL(request.url).origin` (used by `#sameOrigin`, WebAuthn `rpId`/origin checks, and OAuth issuer/resource checks).
  2. Sending `GET //evil.example/phish` to the ACME port-80 listener (`listenForChallenges`) returned `301 Location: https://evil.example/phish` (open redirect).
  3. An invalid `Host` header caused an unhandled `TypeError` (500) instead of 400.
- **Root cause:** `packages/kernel/haraka/src/http.ts` and `packages/services/onboard/src/responder-listener.ts` passed untrusted `req.url` directly as the first argument to `new URL(req.url, base)`, which interprets `//host/...` and foreign `http://host/...` as overriding `base`'s origin.
- **Systemic fix:** Added shared `parseRequestUrl(rawUrl, hostHeader, secure)` in `packages/kernel/haraka/src/http.ts` (exported from `haraka` and reused in `http.ts` request/upgrade handlers and `onboard/src/responder-listener.ts`). It validates `Host` cleanly, anchors origin-form targets (`/...`) strictly onto `base.origin`, rejects foreign absolute-form targets with 400, and strips leading extra slashes before redirecting in `responder-listener.ts`.
- **Regression tests:** `packages/kernel/haraka/test/http-limits.test.ts` and `packages/services/onboard/test/responder-listener.test.ts`.

### SD4: Prototype pollution in `@haraka/config` object merge and path setter (Medium)

- **Attack vector:** A JSON/YAML config file or object containing `"__proto__"` keys passed through `merge()`, `resolveRefs()`, or `setPath()` could alter prototypes or pollute `Object.prototype`.
- **Root cause:** `parseIni` already filtered `UNSAFE` keys, but `packages/kernel/config/src/resolve.ts` (`merge`, `resolveRefs`, `setPath`) did not.
- **Systemic fix:** Added `UNSAFE_KEYS` (`__proto__`, `constructor`, `prototype`) and `Object.hasOwn` guards to `merge`, `resolveRefs`, and `setPath`.
- **Regression test:** `packages/kernel/config/test/loader.test.ts`.

### SD5: Webmail HTML/CSS sanitiser crash and remote-content bypasses (Medium)

- **Attack vectors:**
  1. An email with attributes on `<head>` (e.g. `<head id="x">` or `<head class="c">`) threw `TypeError: Cannot read properties of null (reading '1')` in `createSanitiser`, DoSing rendering of the message.
  2. CSS hex escapes (`@9 mport`, `= rl(...)`) and `image-set("https://...")` / `-webkit-image-set(...)` bypassed `cleanCss` remote-content stripping and counting (`remoteBlocked`).
  3. `<area href="...">` kept caller-chosen `target` without `rel="noopener noreferrer"`.
- **Root cause:** `/<head>([\s\S]*?)<\/head>/i` assumed `<head>` had no attributes; `cleanCss` matched literal `@import` and `url()` without CSS unescaping or `image-set()`.
- **Systemic fix:** In `packages/services/webmail/src/sanitise.ts`: strip attributes from `HEAD` in `afterSanitizeAttributes`; apply `rel="noopener noreferrer"` and `target="_blank"` to both `A` and `AREA`; unescape CSS escapes (CSS Syntax §4.3.7) and linearly inspect `image-set()`/`-webkit-image-set()` (ReDoS-safe) before stripping remote URLs.
- **Regression test:** `packages/services/webmail/test/sanitise.test.ts` + verified with `test/tools/redos.test.ts`.

### SD6: Multi-process IPC socket permissions, unbounded framing, and dynamic RPC method dispatch (Medium)

- **Attack vectors:**
  1. `serveDriver` (`store-sqlite`) and `createIpcNotifierHub` (`notify`) listened on Unix domain sockets with default umask (`0o755`), allowing other local OS users to connect to the mail store or beacon hub.
  2. `FrameReader` (`store-sqlite`) and `lineSplitter` (`notify`) buffered arbitrarily large frames/lines without a cap, and uncaught frame decode errors could crash the IPC listener.
  3. `serveDriver` invoked `driver[req.m]` / `d[req.m]` dynamically without an allow-list, allowing inherited properties (`constructor`, `__proto__`, etc.) to be looked up.
- **Systemic fix:**
  - `chmod` socket files to `0o600` on listen in `serveDriver` and `createIpcNotifierHub`, and create `socketDir` with `0o700` in `startStoreProcesses`.
  - Bound `FrameReader` (`MAX_FRAME_BYTES = 128 MiB`) and `lineSplitter` (`DEFAULT_MAX_LINE = 256 KiB`) and destroy sockets cleanly on framing/decode errors.
  - Enforce explicit `DRIVER_ALLOWED`, `ACCOUNT_ALLOWED`, and `GW_ALLOWED` sets in `serveDriver`.
- **Regression tests:** `packages/storage/notify/test/{ipc,resp}.test.ts` and `packages/storage/store-sqlite/test/sqlite.test.ts`.

### SD7: SSRF guard missed IPv4-translated IPv6 (`::ffff:0:0:0/96`) (Medium)

- **Attack vector:** `::ffff:0:127.0.0.1` and `::ffff:0:169.254.169.254` passed `isPublicAddress()` as globally reachable.
- **Root cause:** `NON_PUBLIC_V6` in `packages/kernel/core/src/public-net.ts` covered `::/96`, `::ffff:0:0/96` (via `embeddedV4`), and NAT64 `64:ff9b::/96`, but omitted RFC 2765 IPv4-translated `::ffff:0:0:0/96`.
- **Systemic fix:** Added `::ffff:0:0:0/96` to `NON_PUBLIC_V6` in `packages/kernel/core/src/public-net.ts`.
- **Regression test:** `packages/kernel/core/test/public-net.test.ts`.

### SD8: OAuth `redirect_uri` enforcement and malformed percent-encoding handling (Low/Medium)

- **Attack vectors:**
  1. OAuth `/oauth/token` (`authorization_code`) skipped `redirect_uri` equality when `redirect_uri` was omitted from the token request, violating OAuth 2.1 §4.1.3 / RFC 6749 §4.1.3 (which requires exact match whenever `redirect_uri` was present in the authorization request — always true here).
  2. Malformed percent-encoding (`%ZZ`) in URL path parameters caused unhandled `URIError` (500) in `haraka/src/admin.ts`, `onboard/src/routes.ts`, `auth/src/oauth/server.ts` (`handleGrants`), and `store/src/sharing/service.ts` (`resolveGrantee`).
- **Systemic fix:** Required `stringField(body, 'redirect_uri') === c.redirectUri` unconditionally in `OAuthServer.#token`, and guarded every remaining `decodeURIComponent` call in route/grantee parsing to return 400/404/null cleanly.
- **Regression tests:** `packages/services/auth/test/oauth.test.ts`, `packages/services/admin-ui/test/clients.test.ts`, `packages/kernel/haraka/test/admin.test.ts`, `packages/services/onboard/test/service.test.ts`, `packages/storage/store/test/sharing-units.test.ts`.

### SD9: Streaming response size cap in DNS doctor MTA-STS policy fetch (Low)

- **Attack vector:** A hostile `mta-sts.<domain>` server responding with a very large body caused `defaultFetchPolicy` to buffer the entire response via `await res.text()` before calling `.slice(0, 65_536)`.
- **Systemic fix:** Stream chunks in `packages/services/onboard/src/doctor.ts` (`defaultFetchPolicy`) and cancel the response body as soon as `65_536` bytes are collected.

## Audited and found sound

- **Webmail `preview.ts` / `static.ts` / `config.ts`**: `inertType` restricts inline blobs to raster images, PDF, and `text/plain` (SVG/HTML become `application/octet-stream`); `assetName` blocks NUL, backslashes, `.` and `..`; `appCsp` sets `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`.
- **Auth SASL / WebAuthn / TOTP / OIDC / Directory**: SCRAM channel-binding downgrade (`y`), decoy timing, TOTP single-use step consumption, WebAuthn `rpIdHash`/`UP`/`UV`/`signCount` monotonicity, OIDC mandatory `aud` & algorithm allow-list, tenant boundary checks in `AdminApi` and `SqlDirectory` all hold.
- **Autoconfig**: `parseAddress` strictly validates local/domain before XML/plist output; all XML/plist values pass through `escapeXml`; `parsePoxRequest` is linear-time.
- **Storage SQL / FTS5 / Blobs / Queue**: SQLite/Postgres queries are parameterized; FTS5 escapes `"` in phrases (`""`); `blob-fs`/`blob-pack`/`blob-s3` enforce 64-hex SHA-256 blob IDs; `FsQueueStore` uses safe ID validation; SMTP `STARTTLS` clears prior `AUTH`/relaying state and headers enforce `assertHeaderField`.
