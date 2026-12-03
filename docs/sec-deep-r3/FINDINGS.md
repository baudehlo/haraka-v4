# sec-deep-r3: third-wave adversarial security audit findings

Third-wave deep audit targeting `COMPRESS=DEFLATE` decompression bombs, post-perf fast paths (`Mailbox/get` rights and Lever 4 `direct_local`), JMAP Web Push, POP3 and ManageSieve protocol engines, delivery alias/forwarding expansion and LMTP, legacy v3 compat, and OAuth loopback redirect matching.

## Summary

| ID | Severity | Class | Systemic Choke Point | Status |
| --- | --- | --- | --- | --- |
| R3-1 | Critical | `COMPRESS=DEFLATE` raw-DEFLATE decompression bomb DoS (unbounded expansion ratio inside `inflate.write` + missing ratio/window guard) | `packages/protocols/wire/src/{socket-driver,driver}.ts` + `test/security/guards.test.ts` | Fixed |
| R3-2 | High | ManageSieve STARTTLS plaintext-pipeline smuggling (CVE-2011-0411: bytes pushed while reply flushes before TLS handshake executed after `tls-established`) and missing `pre-auth` timeout after `UNAUTHENTICATE` | `packages/protocols/managesieve/src/engine.ts` | Fixed |
| R3-3 | High | Delivery alias/list/group expansion exponential DAG ("billion-laughs") CPU/directory bomb and unbounded wide fan-out amplification | `packages/services/deliver/src/resolve.ts` | Fixed |
| R3-4 | High | JMAP Web Push DoS amplification (unbounded subscriptions per account), off-curve/non-uncompressed P-256 `p256dh` keys accepted at create time, missing default outbound HTTP timeout and explicit `redirect: 'error'` on custom fetch seams | `packages/protocols/jmap/src/push/{subscription,ece,webpush}.ts` | Fixed |
| R3-5 | Medium | JMAP `Mailbox/get` served stale cached `mb.myRights` from `AccountView` on shared accounts after group membership revocation (reporting revoked `mayShare` and causing `serverFail` when `getAcl` rejected with `NOPERM`) | `packages/protocols/jmap/src/mail/mailbox.ts` | Fixed |
| R3-6 | Medium | Delivery-time Sieve `reject`/`ereject` passed unsanitized CR/LF and non-ASCII text into SMTP/LMTP replies and DSN `Diagnostic-Code` fields | `packages/services/deliver/src/service.ts` | Fixed |
| R3-7 | Medium | Legacy `memoizeConfigReads` resolved relative traversal paths (`../../etc/passwd`) and called `fs.existsSync` / tracked invalid names before `haraka-config`'s `safe_resolve` ran (crashing `stopLegacyConfigWatchers`); `copyConfig` and queue `jsonNotes` did not strip `__proto__`/`constructor`/`prototype` keys | `packages/kernel/legacy/src/config-memo.ts`, `packages/kernel/haraka/src/queue-default.ts`, `test/security/guards.test.ts` | Fixed |
| R3-8 | Low/Medium | OAuth loopback `redirect_uri` matcher accepted fragments (`#frag`) and userinfo (`evil@127.0.0.1`) in violation of RFC 6749 §3.1.2 | `packages/services/auth/src/oauth/server.ts` | Fixed |
| R3-9 | Low | LMTP-out client indexed `accepted[i]` and `rcpts[rcptReplies++]` without bounds checks on excess server replies (causing `outcome.set(undefined, ...)` and stalling `QUIT` when `ev.replies.length > accepted.length`) | `packages/services/deliver/src/lmtp-out.ts` | Fixed |

## Finding details

### R3-1: `COMPRESS=DEFLATE` raw-DEFLATE decompression bomb DoS (Critical)

- **Attack.** An authenticated IMAP client enables `COMPRESS=DEFLATE` (RFC 4978) and sends a ~50 KiB raw-DEFLATE stream of zeros (compressing 50+ MiB at ~1028:1), either after the `OK` reply or pipelined in `pending` bytes right behind `COMPRESS DEFLATE`.
- **Root cause.** `SocketConnection.#compress` created `zlib.createInflateRaw()` with default chunk sizing and no expansion ratio bound. A single small compressed write inflated tens of megabytes of payload into memory and engine parsing before backpressure could terminate the abuse.
- **Systemic fix.** In `packages/protocols/wire/src/socket-driver.ts` and `driver.ts`:
  - Configure `zlib.createInflateRaw({ chunkSize: 16_384 })`.
  - Track actual compressed bytes consumed via `inflate.bytesWritten` deltas against inflated output bytes in a sliding window (`windowCap = 4 * inflateMinBytes`, halving both counters at the cap so early incompressible traffic cannot mask a later bomb).
  - Once inflated output reaches `inflateMinBytes` (default 1 MiB), destroy the inflater and socket with a `conn_id`-bound warning whenever expansion exceeds `maxInflateRatio` (default 100:1).
  - Route both socket data and `pending` bytes behind `COMPRESS` through `#feedInflate` for uniform backpressure.
  - Added a repo-wide static guard in `test/security/guards.test.ts` requiring every `createInflateRaw()` / `createInflate()` in `src/` to enforce a decompression bomb guard.
  - Hardened timing-sensitive write-backpressure tests in `packages/protocols/wire/test/driver.test.ts` to poll deterministically rather than sleep fixed windows.
- **Verification.** `packages/protocols/wire/test/compress.test.ts` verifies: (a) a 50 KiB → 50 MiB raw-DEFLATE bomb is aborted below 2 MiB inflated with a logged warning and closed socket, (b) a bomb hidden in `pending` bytes behind `COMPRESS` is aborted, (c) early incompressible traffic does not mask a later bomb, and (d) legitimate 205 KiB highly-compressible ASCII traffic succeeds cleanly.

### R3-2: ManageSieve STARTTLS plaintext injection & post-UNAUTHENTICATE missing pre-auth timeout (High)

- **Attack.** (1) A MITM injects plaintext ManageSieve commands into the TCP stream after `STARTTLS` while the server's `OK "Begin TLS negotiation"` reply is flushing before TLS takes over the socket (CVE-2011-0411 class). (2) A client authenticates, issues `UNAUTHENTICATE`, and holds the connection open indefinitely without triggering a pre-auth timeout.
- **Root cause.** `ManageSieveEngine` set `#hold = true` on `STARTTLS` and cleared `#buf` on `OK`, but `push()` still appended any bytes arriving before `tls-established` into `#buf`, and `tls-established` called `#parse()` on them. On `UNAUTHENTICATE`, `AUTH_IDLE_TIMER` was cleared without re-arming `PRE_AUTH_TIMER`.
- **Systemic fix.** Added `#upgrading` state in `packages/protocols/managesieve/src/engine.ts` so `push()` drops any plaintext bytes arriving between `STARTTLS` `OK` and `tls-established`, matching `Pop3Engine`'s `#mode === 'tls'` guard. Re-armed `PRE_AUTH_TIMER` on `UNAUTHENTICATE` `OK`.
- **Verification.** `packages/protocols/managesieve/test/engine.test.ts` verifies both plaintext bytes pushed during TLS upgrade are dropped and `UNAUTHENTICATE` re-arms `pre-auth`.

### R3-3: Delivery alias/list/group expansion DAG & fan-out bombs (High)

- **Attack.** (1) A 10-level diamond alias DAG (`a0 -> a1, b1; a1 -> a2, b2; b1 -> a2, b2; ...`) stays within `maxDepth = 10` and avoids cycles on any single branch, yet causes 2^10+ recursive directory lookups per recipient ("billion-laughs" expansion). (2) A single alias/list/group expanding to thousands of external or local targets amplifies one message into thousands of outbound forwards or mailbox deliveries.
- **Root cause.** `Resolver.#address` and `#members` tracked `seen` only per branch (`new Set(seen).add(key)`), re-expanding shared DAG nodes exponentially, and enforced no total expansion budget.
- **Systemic fix.** In `packages/services/deliver/src/resolve.ts`, replaced per-branch `seen` copies with a shared per-recipient `visited` set and a hard `maxExpanded` budget (default `DEFAULT_MAX_EXPANDED = 1000`). Exceeding the cap aborts expansion, clears partial locals/forwards, and rejects the recipient cleanly with `550 5.4.6`.
- **Verification.** `packages/services/deliver/test/service.test.ts` verifies a 9-level diamond DAG runs in linear lookups (<= 50 vs 1,535 before) and a 1,200-target alias is rejected with `550 5.4.6` and zero partial forwards.

### R3-4: JMAP Web Push amplification, off-curve P-256 keys, and outbound fetch hardening (High)

- **Attack.** (1) An authenticated user creates hundreds or thousands of `PushSubscription` objects so every incoming email triggers a large burst of outbound HTTP requests. (2) A client submits a 65-byte `p256dh` value that is not an uncompressed point on P-256 (wrong prefix or off-curve), passing create-time length validation and crashing every subsequent push encryption attempt. (3) Callers injecting a custom `fetch` seam into `sendPush` lacked `redirect: 'error'` and a default timeout signal.
- **Root cause.** `WebPush` in `subscription.ts` had no per-account subscription cap; `validKeys` checked only decoded byte lengths (65 / 16) rather than curve validity; `sendPush` passed `signal: opts.signal ?? null` without a default timeout or `redirect: 'error'`.
- **Systemic fix.** Added `checkP256Point` in `packages/protocols/jmap/src/push/ece.ts` using ECDH curve validation and invoked it in `validKeys`; added `DEFAULT_MAX_PUSH_SUBSCRIPTIONS = 20` (configurable via `WebPushOptions.maxSubscriptions`, returning JMAP `SetError('overQuota')` past the cap); added `DEFAULT_PUSH_TIMEOUT_MS = 10_000` and `redirect: 'error'` in `packages/protocols/jmap/src/push/webpush.ts`.
- **Verification.** `packages/protocols/jmap/test/push.test.ts` and `packages/protocols/jmap/test/push/webpush.test.ts`.

### R3-5: JMAP `Mailbox/get` stale cached `myRights` on shared accounts (Medium)

- **Attack / Failure.** A sharee holds `mayShare` via a group grant plus `mayReadItems` directly, then is removed from the group without modifying the mailbox ACL (so the mailbox `modseq` does not change). After `membership_ttl` elapses, the sharee calls `Mailbox/get`.
- **Root cause.** The `Mailbox/get` fast-path read `'myRights' in mb ? String(mb.myRights) : ...` from `AccountView.mailboxes`, which only refreshes on store mailbox changes. Because `mb.myRights` still contained the revoked `'a'` letter, `Mailbox/get` either reported stale rights or called `getAcl`, which threw `STORE_NO_PERMISSION` and surfaced as `serverFail`.
- **Systemic fix.** In `packages/protocols/jmap/src/mail/mailbox.ts`, keep the zero-RPC owner fast-path (`account.isOwn ? SUPPORTED_RIGHTS.mailbox`) and always query live `account.store.myRights(mb.id, ctx.signal)` for non-owner (shared) accounts.
- **Verification.** `packages/protocols/jmap/test/sharing-api.test.ts` verifies group membership revocation updates `myRights` and sets `shareWith: null` immediately on `Mailbox/get` without hitting the owner fast-path.

### R3-6: Delivery-time Sieve `reject`/`ereject` CR/LF & non-ASCII sanitization (Medium)

- **Attack.** A user's Sieve script contains `reject "No thanks\r\n250 2.0.0 spoofed"` or non-ASCII text. At delivery time (LMTP-in, `direct_local`, or queued delivery), `execute()` constructed `reply(550, '5.7.1', a.reason)` directly without calling `smtpRefusal`, leaving raw CR/LF and non-ASCII text inside `o.reply.lines` and `o.dsn.diagnostic.text`.
- **Root cause.** `refusalOf()` (SMTP-time check) used `smtpRefusal(r.reason)` (RFC 5429 §2.1.1), while `execute()` (delivery-time) bypassed it.
- **Systemic fix.** Routed delivery-time `reject`/`ereject` through the shared `smtpRefusal()` helper in `packages/services/deliver/src/service.ts`.
- **Verification.** `packages/services/deliver/test/service.test.ts` verifies CR/LF and non-ASCII Sieve reject strings are cleanly sanitized in both `reply.lines` and `dsn.diagnostic.text`.

### R3-7: Legacy `config-memo` traversal pre-check & watcher leak; `copyConfig` and `jsonNotes` prototype-key stripping (Medium)

- **Attack.** (1) A legacy plugin calling `config.get('../../etc/passwd')` caused `memoizeConfigReads` to resolve the path outside `root_path`, probe `fs.existsSync` on arbitrary filesystem paths, and register the escaping name in the `watched` map BEFORE `haraka-config` threw — causing `stopLegacyConfigWatchers` to crash later on shutdown. (2) Plain-object copies in `copyConfig` assigned `out['__proto__'] = ...`, invoking the prototype setter; `jsonNotes` preserved `__proto__`/`constructor`/`prototype` own keys into serialized queue notes.
- **Root cause.** `config-memo.ts` validated paths only inside `haraka-config`'s inner `get()` after probing and tracking; `copyConfig` and `jsonNotes` did not filter forbidden prototype keys.
- **Systemic fix.** Added `safeConfigPath` validation up front in `memoizeConfigReads` (before `fs.existsSync` or `track()`), moved `track()` after `get.call()` succeeds, and stripped `__proto__`, `constructor`, and `prototype` in both `copyConfig` (`packages/kernel/legacy/src/config-memo.ts`) and `jsonNotes` (`packages/kernel/haraka/src/queue-default.ts`). Extended `test/security/guards.test.ts` to cover both helpers.
- **Verification.** `packages/kernel/legacy/test/config-memo.test.ts`, `packages/kernel/haraka/test/direct-local.test.ts`, and `test/security/guards.test.ts`.

### R3-8: OAuth loopback `redirect_uri` fragment and userinfo rejection (Low/Medium)

- **Attack.** A client registered with `http://127.0.0.1/cb` passes `http://127.0.0.1:9999/cb#frag` or `http://evil@127.0.0.1:9999/cb` to `/oauth/authorize`.
- **Root cause.** `redirectMatches` compared `protocol`, `hostname`, `pathname`, and `search`, omitting `hash`, `username`, and `password`; `validRedirectUri` also permitted `username`/`password`.
- **Systemic fix.** Reject any URI with `hash`, `username`, or `password` in both `validRedirectUri` and `redirectMatches` (`packages/services/auth/src/oauth/server.ts`).
- **Verification.** `packages/services/auth/test/oauth.test.ts`.

### R3-9: LMTP-out bounds checks on excess server replies (Low)

- **Attack / Edge case.** A misbehaving LMTP peer sends more `RCPT` or post-`DATA` per-recipient replies than accepted recipients, causing `outcome.set(undefined, r)` and preventing `ev.replies.length === accepted.length` from triggering `QUIT`.
- **Systemic fix.** Guard array lookups in `packages/services/deliver/src/lmtp-out.ts` and quit once `ev.replies.length >= accepted.length`.
- **Verification.** `packages/services/deliver/test/lmtp-out.test.ts`.

## Audited and found sound

| Surface | Why it holds |
| --- | --- |
| Lever 4 `direct_local` (`packages/kernel/haraka/src/queue-default.ts`) | Correctly bypasses `direct_local` when `txn.relaying` is true, when any recipient requests `NOTIFY=SUCCESS`, or when any recipient is non-local; rejects synchronously on single-recipient or all-recipient permanent refusals (Sieve reject, over-quota) without backscatter; falls back only unsettled recipients on partial failure so settled recipients are never double-delivered; preserves unverified-sender backscatter drop policy (verified with new tests for unverified partial multi-rcpt failure and case-variant duplicate recipients). |
| POP3 (`packages/protocols/pop3/**`) | `Pop3Engine` already drops pipelined bytes on `STLS` and ignores `push()` while `#mode === 'tls'` (CVE-2011-0411 safe), enforces `maxLine`/`maxAuthLine`, enforces one-shot `pre-auth` timer, redacts `PASS` and `AUTH` in both session logs (`PASS ****`, `AUTH <mech> ****`) and wire protocol tracing (`PASS ***`, `AUTH ***`). |
| JMAP Web Push `publicFetch` (`packages/kernel/core/src/public-net.ts`, `packages/protocols/jmap/src/push/webpush.ts`) | `publicFetch` uses `node:http`/`https` directly (never follows redirects) with `publicLookup` SSRF enforcement on the resolved socket IP, and `sendPush` cancels `res.body` immediately (`await res.body?.cancel()`). |
| Legacy `haraka-notes` & `haraka-config` (`node_modules/haraka-{notes,config}`) | Upstream `haraka-notes` rejects `__proto__`/`constructor`/`prototype` segments with `TypeError`; `haraka-config` rejects relative `..` traversal in `safe_resolve`; `Connection.set` skips forbidden keys. |
| Auth LDAP / SCRAM / TOTP / WebAuthn / WebAuth | LDAP escapes all filter assertion values (RFC 4515 §3) and runs decoy lookups/binds for timing parity; SCRAM/TOTP/WebAuthn use `timingSafeEqual`; `WebAuth` enforces CSRF tokens on unsafe methods (including `Upgrade`). |
