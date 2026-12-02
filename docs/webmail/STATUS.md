# s-webmail: STATUS

Branch `s-webmail`. `packages/services/webmail`: a JMAP-only webmail (Preact SPA) and the `ServiceFactory` that serves it at
`/webmail` on the shared HTTP listener. Decisions: [DECISIONS.md](DECISIONS.md). Requests to other owners:
[requests.md](requests.md).

## Done

- **Service** (`src/service.ts`, `src/static.ts`, `src/config.ts`): `export const service` for `config/services`
  (`@haraka/webmail`), mount `/webmail` with `auth: none`; `webmail.ini` (title, session_url, auth_url, undo_send,
  assets, `[csp] connect`) with hot reload of `/webmail/config.json`; assets in memory with ETag/304, brotli/gzip,
  immutable caching of hashed files; CSP, `X-Frame-Options: DENY`, nosniff, no-referrer, COOP/CORP, Permissions-Policy;
  path traversal refused; builds the app at start in a checkout when `ui-dist/` is missing. Checked under the real
  server (`haraka -c` on a copy of examples/suite).
- **JMAP client** (`src/jmap/client.ts`): session, per-microtask batching split by `maxCallsInRequest`, back-references,
  method/request errors (RFC 8620 §3.6), upload/download, push over the event source with reconnect and resync.
- **Models** (`src/state/`): folders tree with counts; the conversation list (collapseThreads, paged on demand);
  selection (toggle, shift-range, all), cursor, open thread; optimistic archive/delete/move/spam/flag/read with Undo;
  folder create/rename/move/delete; push applied with /changes and /queryChanges. Compose: autosaved drafts (one save
  at a time), attachments, identity switch with signature swap, send with an undo window (held on the server via HOLDFOR when it offers `maxDelayedSend`, else in the client), `$answered`/`$forwarded`,
  Sent move via `onSuccessUpdateEmail`. Settings: identities (name, reply-to, signature) and VacationResponse.
- **Search** (`src/search.ts`): free text, `from: to: cc: bcc: subject: body: in: has: is: before: after: larger:
  smaller:`, quotes, `-`, `OR`, parentheses; search as you type (200 ms pause); matches highlighted from SearchSnippet/get (rendered as text, never as server HTML).
- **Security** (`src/sanitise.ts`, `src/auth.ts`): DOMPurify + sandboxed `srcdoc` frame with its own CSP, remote
  images blocked with "Load images", `cid:` images, noopener links, `mailto:` → compose; cookie sign-in with an
  in-memory CSRF token; nothing secret in storage.
- **UI** (`ui/`): three-pane split view, per-message reply/forward/mark-unread/download (.eml), storage quota meter
  (RFC 9425), conversation view with folded quotes, virtual list, keyboard shortcuts (j/k,
  o/Enter, u/Esc, r/a/f, e, #, s, Shift+I/U, !, x, \* a, m, z, /, c, Ctrl+Enter, g i/d/s/a/t, ?), drag rows to
  folders, drag files into compose, multi-select bulk actions, toasts with Undo, dark mode (system or forced), mobile
  layout (drawer, one pane), settings (identities, vacation, appearance, filters placeholder, shortcuts).

## Numbers

- node:test (130 tests), `packages/services/webmail` group: 99.85 % lines, 97.91 % branches, 96.75 % functions (gate 95).
- Playwright (Chromium, `e2e/`): 24 tests: rich text, session expiry back to sign-in, drafts open in compose, per-message actions and quota, second-factor sign-in, address suggestions, sign-in/out, keyboard, search operators, bulk + drag-to-move, folders,
  push, deep links, compose/undo send/Sent/recipient delivery, reply/forward/autosave, attachments (picker + drop),
  hostile HTML, CSP headers, CSRF refusal, identity + vacation settings, dark mode, mobile, 10k performance.
- 10,000 messages (6926 conversations after threading): first rows 297 ms after sign-in,
  at most 30 rows in the DOM, scroll frame p50 8.3 ms, p95 10.7 ms
  (1098 frames, headless Chromium; 16.7 ms = 60 fps).
- Bundle: 121 KB minified JS (Preact + DOMPurify + app), 11 KB CSS.

- Real server (`npm run e2e:suite`: s-server + @haraka/auth + @haraka/jmap + @haraka/webmail): 11 tests pass: image attachment preview, installable app (manifest, service worker, offline start, notification opt-in), send later + Scheduled cancel, server-side undo send, delivery to a second local user, sign-in
  through `/auth` (cookie + CSRF), list, read with hostile HTML, flag/archive/undo surviving a reload, compose and
  send to Sent, reply quoting and threading, folders, drag-to-move, `from:` and `in:` search.

## Gaps

- Web Push delivery itself is not tested end to end: headless Chromium has no push service. The pieces are tested: push payload handling (node), PushSubscription register/verify (node), and service worker, manifest and opt-in (Playwright). packages/protocols/jmap's service now passes its VAPID keys to the server (it never did, so RFC 9749 was not advertised).

- Fixed in packages/protocols/jmap (parent's request): EmailSubmission recipients in a local or alias domain of the directory
  now go to the `local` class (the delivery step), like SMTP (s-server S11); before, every recipient went `remote`
  by MX (J11), so alice→bob never arrived. `directoryRoute` + `packages/protocols/jmap/test/route.test.ts`; the suite e2e
  checks bob receives it.
- Fixed in packages/protocols/jmap (parent's request): an aborted request (browser reload mid-sync) crashed the whole server
  through an unhandled rejection in `AccountView.sync`; `packages/protocols/jmap/test/abort.test.ts` is the regression test.
- Rich text has no inline images or tables (D9); address suggestions merge loaded mail with JMAP Contacts cards (every book, Autosaved included); no rich-text signatures.
- Filters wait for JMAP Sieve (D18). 

## Temp dirs

Tests create and remove `$TMPDIR/webmail-*` (service tests) and `$TMPDIR/webmail-suite-*` (suite e2e). Once, on
2026-11-29, I removed leftover `$TMPDIR/webmail-*` directories by that glob; no other prefix was touched.

## Re-run

```sh
npm test -- packages/services/webmail/test/*.test.ts            # node tests
node tools/coverage/run.ts --lcov /tmp/w.lcov packages/services/webmail/test/*.test.ts
npm run e2e -w @haraka/webmail                          # builds the app, fake server on port 0, Playwright
npm run e2e:suite -w @haraka/webmail                    # the same app against the real server
npm run dev -w @haraka/webmail                          # http://127.0.0.1:26080/webmail/  alice@example.com / alice-password
```
