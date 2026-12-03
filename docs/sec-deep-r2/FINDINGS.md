# sec-deep-r2: second-wave adversarial security audit findings

Second-wave deep audit targeting surfaces not deeply covered by Round 1 (`sec-deep-proto` DP1-DP10 and `sec-deep-core` SD1-SD9), plus repo-wide systemic guard tests so covered vulnerability classes cannot regress.

## Summary

| ID | Severity | Class | Systemic Choke Point | Status |
| --- | --- | --- | --- | --- |
| R2-1 | High | SQLite FTS5 trigram quadratic CPU DoS, NUL-byte query crash (`unterminated string`), empty-query syntax error, and unguarded IPC method dispatch | `packages/storage/search-fts5/src/{account-index,host}.ts` | Fixed |
| R2-2 | Medium | MTA-STS unbounded in-memory domain cache (OOM under random recipient floods) and duplicate singleton keys (`version`/`mode`/`max_age`) accepted contrary to RFC 8461 §3.2 | `packages/services/outbound/src/mta-sts.ts` | Fixed |
| R2-3 | Medium | TLS-RPT amplification via unbounded `_smtp._tls` `rua` URI and `mailto:` recipient fan-out, uncancelled HTTP response bodies, and uncleaned control/quote characters in report headers | `packages/services/outbound/src/tls-rpt-send.ts` | Fixed |
| R2-4 | Medium | Mailauth ARC verification omitted configured `min_bits` (accepting weaker RSA keys on earlier ARC-Seal hops than configured) and SPF omitted RFC 7208 §4.6.4 elapsed-time cap | `plugins/mailauth/src/verify.ts` | Fixed |
| R2-5 | Medium | Rspamd HTTP client buffered unbounded response bodies, followed HTTP redirects, and allowed malformed milter headers to crash scanning instead of discarding them | `plugins/rspamd/src/rspamd.ts` + `@haraka/core/public-net` (`readLimitedText`) | Fixed |
| R2-6 | Medium | ACME HTTP-01 client did not validate `challenge.token` as base64url before publishing and buffered CA responses without a size cap | `packages/services/onboard/src/acme/{client,responder}.ts` + `readLimitedText` | Fixed |
| R2-7 | Medium | Standalone JMAP `node:http` adapter (`toRequest` / `serveJmap`) used two-argument `new URL(req.url, base)`, allowing protocol-relative (`//evil/…`) and foreign absolute URI origin spoofing | `packages/protocols/jmap/src/node.ts` | Fixed |
| R2-8 | Low | S3 XML entity decoder (`xmlText`) threw uncaught `RangeError` on out-of-range or surrogate numeric character references (`&#x110000;`, `&#xD800;`) | `packages/storage/blob-s3/src/client.ts` | Fixed |
| R2-9 | Guard | Repo-wide static + behavioral security regression guards (HTTP URL origin resolution, Unix-socket `0o600`/`0o700` permissions, prototype-pollution fuzzing across JMAP, Groupware, Config, MTAHooks) + prototype guard completion in `legacy/connection.ts` and `mtahooks/state.ts` | `test/security/guards.test.ts`, `packages/kernel/legacy/src/connection.ts`, `plugins/external/src/mtahooks/state.ts` | Fixed |

## Finding Details

### R2-1: SQLite FTS5 trigram query DoS, NUL crash, and unguarded IPC dispatch (High)
- **Attack vector:** Any authenticated IMAP or JMAP user running `SEARCH` / `Email/query` with (a) a long repeated-character query (`"a".repeat(1000)`) against a repeated-character message triggers ~4 s synchronous CPU stall per 50 matching rows in SQLite's FTS5 trigram phrase matcher; (b) a query containing a NUL byte (`"ab\x00cd"`) causes `SqliteError: unterminated string`; (c) an empty term list causes `fts5: syntax error near ""`; (d) `runFts5Host` dispatched `handlers[method]` without `Object.hasOwn`.
- **Root cause:** `narrows` checked only length >= 3; `phrase` passed unbounded text and NUL bytes into `MATCH`; `candidates` did not guard empty/invalid term lists; `host.ts` indexed a plain object.
- **Systemic fix:** Exported `MAX_TRIGRAM_TERM_CHARS = 64` in `packages/storage/search-fts5/src/account-index.ts`; `narrows` rejects NUL bytes and terms > 64 chars (falling back to the planner's exact scan); `phrase` strips NUL and bounds to 64 chars; `candidates` returns `[]` for empty/unsatisfiable term lists; `host.ts` guards dispatch with `Object.hasOwn(handlers, method)`.
- **Regression tests:** `packages/storage/search-fts5/test/fts5.test.ts` (`fts5 hostile query hardening (R2-1)` + `constructor`/`__proto__` IPC dispatch checks).

### R2-2: MTA-STS unbounded memory cache and duplicate policy key acceptance (Medium)
- **Attack vector:** (a) Sending mail to millions of unique domains with `_mta-sts` records fills `memoryStsCache()` without bound until OOM. (b) A policy file containing duplicate singleton keys (e.g., `mode: none` followed by `mode: enforce`, or duplicate `max_age`/`version`) violates RFC 8461 §3.2 ("MUST NOT appear more than once") yet silently took the first value.
- **Root cause:** `memoryStsCache()` backed by an unbounded `Map`; `parseStsPolicy()` indexed `values.get(key)?.[0]` without rejecting `length > 1`.
- **Systemic fix:** Added LRU eviction with `DEFAULT_STS_CACHE_ENTRIES = 10_000` in `memoryStsCache(maxEntries)` and rejected duplicate `version`, `mode`, or `max_age` lines in `parseStsPolicy()`.
- **Regression tests:** `packages/services/outbound/test/mta-sts.test.ts`.

### R2-3: TLS-RPT reporting amplification and response/header hygiene (Medium)
- **Attack vector:** A malicious recipient domain publishing a `_smtp._tls` TXT record with dozens of `https:` URIs or `mailto:` addresses causes Haraka to fire an unbounded storm of outbound HTTPS POSTs and queued report emails. Additionally, HTTPS POST responses were never drained/cancelled and `reportMessage` interpolated `domain`/`report-id` without stripping control characters or quotes.
- **Root cause:** `parseTlsRptRecord` and `sendTlsReports` did not bound `rua` URI count or `mailto:` recipient count; `sendTlsReports` ignored `res.body`.
- **Systemic fix:** Added `MAX_RUA_URIS = 8` and `MAX_MAILTO_RECIPIENTS = 8`, cancelled `res.body` after every HTTPS POST, and stripped control characters and quotes/backslashes in `reportMessage`.
- **Regression tests:** `packages/services/outbound/test/tls-rpt-send.test.ts`.

### R2-4: Mailauth ARC missing `minBitLength` and SPF missing elapsed-time cap (Medium)
- **Attack vector:** (a) When an operator raises `[main] min_bits` (e.g., `2048`), `verifyArc` passed `strict` and `ip` to `mailauth`'s `arc()` but omitted `minBitLength`, so earlier ARC-Seal hops signed with 1024-bit RSA keys still passed chain validation. (b) `verifySpf` did not pass RFC 7208 §4.6.4's recommended 20 s elapsed-time limit (`maxElapsedTime`), allowing slow DNS chains to hold transactions longer than intended.
- **Root cause:** Missing options forwarding in `plugins/mailauth/src/verify.ts`.
- **Systemic fix:** Forwarded `minBitLength: opts.minBitLength` in `verifyArc` and set `maxElapsedTime: DEFAULT_SPF_TIMEOUT_MS` (20 s) in `verifySpf`.
- **Regression tests:** `plugins/mailauth/test/mailauth.test.ts` (`mailauth security limits (R2-4)`, including 2-hop ARC weak-seal test, DKIM 512-bit key, DMARC duplicate `From:`, SPF 10-lookup loop & 2-void-lookup caps).

### R2-5: Rspamd unbounded response buffering, redirect following, and header-injection crash (Medium)
- **Attack vector:** A compromised or misconfigured Rspamd worker returning a multi-megabyte body, an HTTP 30x redirect, or a `milter.add_headers` entry with CRLF/invalid field names could OOM the worker, redirect POST bodies (and controller `Password` headers) elsewhere, or throw `UNSAFE_VALUE` mid-check.
- **Root cause:** `fetch()` used default redirect following and unbounded `res.json()`, and `rspamdCheck` passed `reply.milter.add_headers` directly to `ctx.headers.add` without per-header error isolation.
- **Systemic fix:** Added shared streaming cap `readLimitedText(res, maxBytes, signal)` in `@haraka/core/public-net`; `rspamd.ts` sets `redirect: 'error'`, caps responses at `MAX_RSPAMD_RESPONSE_BYTES` (1 MiB), cancels non-OK bodies, and validates each milter header via `assertHeaderField` with warn-and-skip on invalid entries.
- **Regression tests:** `plugins/rspamd/test/rspamd.test.ts` (`rspamd hardening (R2-5)`).

### R2-6: ACME challenge token validation and bounded CA response reads (Medium)
- **Attack vector:** A compromised ACME CA returning a non-base64url token (e.g., `../etc/passwd`) would be published into the HTTP-01 responder map without client-side rejection; an oversized CA response would be buffered without limit by `res.json()` / `res.text()`.
- **Root cause:** `AcmeClient.authorize` and `createHttp01Responder().publish` did not validate RFC 8555 §8.3 base64url token syntax; `AcmeClient.#answer` used unbounded `res.json()` / `res.text()`.
- **Systemic fix:** Validated `ACME_TOKEN = /^[A-Za-z0-9_-]{1,256}$/` in `AcmeClient.authorize` and `TOKEN` in `createHttp01Responder().publish`; routed `AcmeClient.#answer` through shared `readLimitedText(res, MAX_ACME_RESPONSE_BYTES)`.
- **Regression tests:** `packages/services/onboard/test/acme-client.test.ts`.

### R2-7: Standalone JMAP HTTP adapter origin spoofing via `new URL(req.url, base)` (Medium)
- **Attack vector:** Sending `GET //evil.example/jmap/session` or `GET http://evil.example/jmap/session` to `serveJmap` / `toRequest` in `packages/protocols/jmap/src/node.ts` replaced `request.url`'s origin with `http://evil.example`, causing JMAP session capability URLs (`apiUrl`, `downloadUrl`, `uploadUrl`, `eventSourceUrl`) to point to the attacker's origin.
- **Root cause:** `packages/protocols/jmap/src/node.ts` used `new URL(req.url ?? '/', base)` instead of origin-bound URL resolution (SD3 fixed `haraka/src/http.ts` and `onboard/src/responder-listener.ts`, missing `jmap/src/node.ts`).
- **Systemic fix:** Replaced with `resolveRequestUrl(req.url, base)` matching `parseRequestUrl` semantics (relative targets always attach to `origin.origin`, foreign absolute targets and invalid origins throw `RangeError` and answer HTTP 400 in `serveJmap`). Guarded repo-wide by `test/security/guards.test.ts`.
- **Regression tests:** `packages/protocols/jmap/test/http.test.ts` and `test/security/guards.test.ts`.

### R2-8: S3 XML numeric entity `RangeError` (Low)
- **Attack vector:** An S3-compatible server returning an out-of-range (`&#x110000;`, `&#99999999999;`) or surrogate (`&#xD800;`) numeric character reference caused `String.fromCodePoint()` in `xmlText` to throw an uncaught `RangeError`, crashing `parseListPage` / error parsing.
- **Root cause:** `xmlText` passed parsed code points straight to `String.fromCodePoint` without XML 1.0 §2.2 range checks.
- **Systemic fix:** Guarded `!(cp <= 0x10ffff) || (cp >= 0xd800 && cp <= 0xdfff)` in `packages/storage/blob-s3/src/client.ts` to keep malformed entities literal.
- **Regression tests:** `packages/storage/blob-s3/test/s3.test.ts`.

## Audited and Confirmed Sound

- **Web Push SSRF (`packages/services/webmail/src/push.ts`, `packages/protocols/jmap/src/push/{subscription,webpush}.ts`):** `webmail/src/push.ts` is purely browser-side JMAP client code; server-side delivery in `jmap/src/push/webpush.ts` routes through `@haraka/core/public-net` `publicFetch` (public IPs only, no redirects, `res.body?.cancel()`, HTTPS-only unless explicit `allowHttp`).
- **TOTP (`packages/services/auth/src/{totp,web/web-auth,directory/sql}.ts`):** Uses `timingSafeEqual`, atomic `UPDATE ... WHERE last_used_at IS NULL OR last_used_at < $1` replay prevention per 30 s step, and feeds every TOTP failure into `Authenticator.fail` (per-IP ban + per-account lock).
- **WebAuthn (`packages/services/auth/src/{webauthn,web/web-auth,directory/sql}.ts`, `admin-ui/src/webauthn.ts`):** Challenges are 256-bit random, 5-min TTL, single-use (`kv.delete` before verify on login and registration), `origin`, `rpIdHash`, `userPresent`, `userVerified`, and signature verified; `signCount` rollback rejected atomically (`sign_count < $1 OR (sign_count = 0 AND $1 = 0)`).
- **ACME key file permissions (`packages/services/onboard/src/acme/store.ts`):** `account.jwk` and `key.pem` written atomically with `0o600` inside `0o700` directories; `normaliseNames` rejects wildcards and path traversal.
- **Outbound MTA-STS fetch & DSN (`packages/services/outbound/src/{mta-sts,dsn,dane}.ts`):** `httpsStsFetch` enforces `publicOnly`, verified TLS cert for `mta-sts.<domain>`, strict HTTP 200 (no redirects), `text/plain`, and 64 KiB streaming cap; `buildDsn` strips control characters via `clean()` and uses 96-bit random boundaries; `dane.ts` enforces DNSSEC `AD`, signature chain, validity window, and MX hostname check.
- **Search Postgres (`packages/storage/search-postgres/src/index.ts`, `store-postgres/src/query.ts`):** Parameterized queries throughout, `LIKE` wildcards escaped, `narrows` rejects NUL and lone surrogates, `websearch_to_tsquery` handles arbitrary input without syntax errors.
- **Blob FS / Queue FS (`packages/storage/blob-fs/src/store.ts`, `packages/storage/queue/src/fs-store.ts`):** Blob IDs strictly validated as `/^[0-9a-f]{64}$/` before path construction, atomic exclusive `'wx'` creation (`0o640` / `0o600` for S3 spools).
- **Mailauth RFC 7208 / 6376 / 9989 / 8617 (`mailauth@8.1.0`):** Enforces 10-lookup SPF limit, 2-void-lookup limit, 10 PTR record limit, DKIM RSA `>= 1024` bits, multiple `From:` rejection under DMARC, and ARC `i=1..50` / `cv=fail` chain rules.
