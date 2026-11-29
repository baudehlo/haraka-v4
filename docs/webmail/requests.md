# s-webmail requests for shared files and other owners

| # | To | File / area | Request | Why |
|---|---|---|---|---|
| R1 | s-server | `examples/suite/config/services` | Add the line `@haraka/webmail` (after the JMAP and auth services once they merge). Verified 2026-11-29 on a copy of the suite: the app is served at `http://<http.ini>/webmail/` | The suite then serves the webmail; e2e can run against it |
| R2 | s-auth | `/auth` endpoints | Implement or confirm the sign-in contract in docs/webmail/DECISIONS.md D5: `POST /auth/login` (JSON) → HttpOnly SameSite=Strict cookie + `{username, csrfToken}`; `GET /auth/session`; `POST /auth/logout`. Tell s-webmail if the shape differs; only `src/auth.ts` changes | The webmail signs in through it |
| R3 | s-jmap / s-server | JMAP `user` mounts | Accept the session cookie from R2 and require `X-CSRF-Token` on POST (API and upload); `GET` downloads and the event source need only the cookie. The session object's `downloadUrl`/`uploadUrl`/`eventSourceUrl` may be relative or absolute | Cookie auth is the CSRF-safe browser path (D5) |
| R4 | parent | root `package.json` | Optional: `"e2e:webmail": "npm run e2e -w @haraka/webmail"` | One command from the root |
| R5 | parent | `tools/build.ts` | Optional: run `npm run build:ui -w @haraka/webmail` so a published package ships `ui-dist/` (until then the service builds the app at start in a checkout) | D15 |
| R6 | parent | `CHANGELOG.md` | Add `feat(webmail): add JMAP webmail and its service` | Shared root file |
