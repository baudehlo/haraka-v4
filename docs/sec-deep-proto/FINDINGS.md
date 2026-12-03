# sec-deep-proto: protocol, delivery and plugin security findings

## Findings

| Id | Severity | Class | Status |
| --- | --- | --- | --- |
| DP1 | Critical | Prototype pollution via RFC 6902 / RFC 8620 JSON patch pointers (JMAP `applyPatch`, MTA Hooks `applyPatch`) | Fixed |
| DP2 | High | IMAP `SETMETADATA`/`GETMETADATA`/`NOTIFY` exposed server-internal `/private/vendor/haraka/*` keys (URLAUTH keys, JMAP identities/vacation, Sieve scripts) | Fixed |
| DP3 | High | CalDAV cross-tenant isolation bypasses: principal disclosure, outbox VFREEBUSY account oracle (`3.7` vs `3.8`), and direct cross-tenant iTIP calendar injection | Fixed |
| DP4 | High | Sieve runtime resource amplification: unbounded `${var}` interpolation expansion, uncounted `foreverypart` loops, and unbounded `replace`/`addheader` message growth | Fixed |
| DP5 | Medium | JMAP DoS: unbounded EventSource/WebSocket push channels per user, sub-second `?ping=0.001` timer flood, unbounded query filter nesting/nodes, unbounded `ResultReference` wildcard fan-out, unbounded `Blob/upload` source lists, and unbounded WebSocket `known` push-state cache | Fixed |
| DP6 | Medium | MCP `mail_save_draft` destroyed non-draft messages via `draftId` (violating reversible-delete invariant) | Fixed |
| DP7 | Medium | MCP operator tools allowed dot-segment path traversal (`.` / `..`) on Admin API URLs | Fixed |
| DP8 | Medium | Auto-ban `MemoryKv` map grew without bound under IP/username floods (OOM) | Fixed |
| DP9 | Medium | Unbounded reply/frame buffers in scanner/KV clients (`clamav` reply, `mtahooks` NDJSON buffer, `ban` RESP2 parser) and IMAP `CATENATE` mid-stream `appendLimit` check | Fixed |
| DP10 | Low | IMAP `FETCH` on a selected shared mailbox called `fetchResponse` with own `MailView` instead of selected `this.#vs`; unguarded `decodeURIComponent` in IMAP `CATENATE`/`parseUrlauth`, JMAP upload/download, and DAV `granteeText` caused 500/SERVERBUG | Fixed |

### DP1: Prototype pollution in JMAP PatchObject and MTA Hooks JSON Patch (Critical)

- **Attack.** Any authenticated JMAP user sends `Email/set`, `Identity/set`, `Calendar/set`, `ContactCard/set`, or `VacationResponse/set` with patch key `"__proto__/polluted": true` (or `constructor`/`prototype`). A compromised or malicious MTA Hooks scanner sends JSON Patch `[{"op": "add", "path": "/__proto__/polluted", "value": true}]`.
- **Impact.** Corrupts `Object.prototype` across the Node.js process, affecting authorization checks, header parsing, and all tenants.
- **Root cause.** `applyPatch` in `packages/protocols/jmap/src/standard.ts` and `parsePointer`/`locate` in `plugins/external/src/mtahooks/patch.ts` traversed object properties without rejecting prototype keys or checking `Object.hasOwn`.
- **Fix (shared choke points).**
  - `packages/protocols/jmap/src/standard.ts`: reject `__proto__`, `constructor`, and `prototype` tokens in `applyPatch` (`SetError('invalidPatch')`) and traverse parents with `Object.hasOwn`.
  - `plugins/external/src/mtahooks/patch.ts`: reject `__proto__`, `constructor`, and `prototype` tokens in `parsePointer` (`PatchError`) and traverse parents with `Object.hasOwn`.
- **Tests.** `packages/protocols/jmap/test/security.test.ts` (`rejects prototype-pollution paths in JMAP PatchObject applyPatch`); `plugins/external/test/mtahooks-units.test.ts` (`refuses what RFC 6902 refuses`).

### DP2: IMAP METADATA allowed clients to read and overwrite server-internal `/private/vendor/haraka/*` keys (High)

- **Attack.** An authenticated IMAP user sends `SETMETADATA INBOX (/private/vendor/haraka/urlauth-key "...")` to set a known HMAC key and forge URLAUTH tokens, or `SETMETADATA "" (/private/vendor/haraka/jmap/identity/forged "{...}")` / `/private/vendor/haraka/sieve/active` to tamper with JMAP identities, vacation responses, and Sieve scripts bypassing validation and scope checks. `GETMETADATA` and `NOTIFY` only hid `URLAUTH_KEY_ENTRY` (case-sensitively), leaving other `/private/vendor/haraka/*` entries readable.
- **Root cause.** `packages/protocols/imap/src/session/session.ts` checked `e.name !== URLAUTH_KEY_ENTRY` on reads only and had no write guard on `SETMETADATA`.
- **Fix (shared choke point).** `isInternalMetadata(name)` in `packages/protocols/imap/src/session/session.ts` matches `/private/vendor/haraka` and `/private/vendor/haraka/*` case-insensitively. Enforced across `SETMETADATA` (returns `NO [NOPERM]`), `GETMETADATA`, `LIST RETURN (METADATA)`, and `NOTIFY` metadata events.
- **Tests.** `packages/protocols/imap/test/security.test.ts` (`refuses SETMETADATA and hides GETMETADATA for server-internal /private/vendor/haraka/* keys`).

### DP3: CalDAV cross-tenant principal disclosure, outbox free/busy oracle, and direct calendar injection (High)

- **Attack 1.** A user in tenant T1 sends `PROPFIND /dav/principals/<T2-account>/` and reads tenant T2's display name and email addresses.
- **Attack 2.** A user in tenant T1 POSTs a `VFREEBUSY` `REQUEST` to `/dav/calendars/<acct>/outbox/` naming a tenant T2 address: existing T2 users return `3.8;No authority` while missing ones return `3.7;Invalid calendar user`.
- **Attack 3.** A user in tenant T1 PUTs a `VEVENT` with `ATTENDEE:mailto:victim@t2.example`. `createScheduler.sendOne` resolved `victim` across tenants via `localAccount()` and called `apply(..., create: true)` directly on T2's groupware store, bypassing tenant isolation, `dav.ini [scheduling] inbound` policy, and iMIP alignment/spam checks.
- **Root cause.** `DavHandler`'s `principalOf` and `Scheduler.localAccount` queried the directory without scoping to the caller's tenant.
- **Fix (shared choke points).**
  - `DavPrincipal.tenant` populated in `davPrincipal()`; `req.principalOf` in `packages/protocols/dav/src/handler.ts` enforces `(found.tenant ?? null) === (await actor()).tenant`.
  - `Scheduler.localAccount(address, signal, tenant?)` enforces `resolved.principal.tenant === tenant`. `outboxPost` passes `(await req.actor()).tenant`; `sendOne` resolves the sender's tenant and passes it so cross-tenant scheduling routes through standard iMIP mail instead of direct local store writes.
- **Tests.** `packages/protocols/dav/test/security.test.ts`.

### DP4: Sieve runtime resource amplification (High)

- **Attack 1.** A script sets a 64 KiB variable `a` and interpolates `"${a}${a}..."` (e.g. 50,000 times in a 256 KiB script) into `addheader`, `replace`, `enclose`, or `vacation`, allocating gigabytes in `Run.str()`.
- **Attack 2.** `foreverypart { }` over a wide or nested MIME tree iterated without calling `step()`, allowing empty loops to bypass `maxSteps`.
- **Attack 3.** Repeated `replace` inside `foreverypart` or repeated `addheader` grew the edited message without bound before `applyMessageEdits` concatenated all chunks.
- **Fix (shared choke point).** In `packages/protocols/sieve/src/interpreter.ts`: added `maxStringLength` (default 256 KiB) enforced in `Run.str()`, `maxEditedBytes` (default 50 MiB) enforced incrementally in `addheader`/`replace` and on final `edited` output in `execute()`, and `this.step(c.pos)` on every `foreverypart` iteration.
- **Tests.** `packages/protocols/sieve/test/security.test.ts`.

### DP5: JMAP EventSource, WebSocket, filter, pointer, and upload amplification (Medium)

- **Attack 1.** `GET /jmap/eventsource?ping=0.001` armed a 1 ms `setInterval`; opening hundreds of EventSource or WebSocket connections per user exhausted memory/watchers; long-lived WebSocket `known` push-state map grew forever.
- **Attack 2.** Deeply nested `FilterOperator` trees in `Email/query`, `CalendarEvent/query`, `ContactCard/query`, or `Principal/query` caused stack overflow / excessive recursion; nested `*` wildcards in `ResultReference` pointers amplified array output; `Blob/upload` accepted unbounded `data` arrays and only checked `maxSizeUpload` after buffering all chunks.
- **Fix (shared choke points).**
  - `packages/protocols/jmap/src/server.ts`: cap concurrent push channels per user (`MAX_PUSH_CHANNELS_PER_USER = 16`, 429 on excess), clamp `ping` to integer seconds `>= 1` (fractional `< 1` disables ping), cap WebSocket `known` map (`MAX_WS_PUSH_STATES = 256`).
  - `packages/protocols/jmap/src/dispatch.ts`: bound `evaluatePointer` `*` expansion (`MAX_POINTER_RESULTS = 10_000`) and enforce `checkFilterTree` (`MAX_FILTER_DEPTH = 16`, `MAX_FILTER_NODES = 256`) centrally in `checkObjectLimits` for every `/query` and `/queryChanges` method.
  - `packages/protocols/jmap/src/blob.ts`: cap `Blob/upload` `data` length (`MAX_DATA_SOURCES = 1000`) and check running byte count against `maxSizeUpload` incrementally.
- **Tests.** `packages/protocols/jmap/test/security.test.ts`.

### DP6: MCP `mail_save_draft` destroyed non-draft messages via `draftId` (Medium)

- **Attack.** A prompt-injected model holding `mail:write` calls `mail_save_draft` with `draftId` set to any Inbox/Sent email id, permanently destroying the message via `Email/set { destroy: [draftId] }` — bypassing MCP's reversible-delete guarantee (`mail_trash` only).
- **Fix.** `mail_save_draft` in `packages/protocols/mcp/src/jmap/mail.ts` fetches the target's `keywords` and refuses any `draftId` that does not exist or lacks `$draft` before issuing `Email/set`.
- **Tests.** `packages/protocols/mcp/test/security.test.ts`.

### DP7: MCP operator tools allowed dot-segment path traversal on Admin API paths (Medium)

- **Attack.** Passing `id: ".."` or `account: ".."` or `domain: ".."` to `queue_discard`, `queue_inspect`, `dns_doctor`, `delivery_results`, `account_disable`, or `account_app_password` produces `/queue/..` or `/directory/principals/..` because `encodeURIComponent('..') === '..'`.
- **Fix.** Shared `segment(value, label)` choke point in `packages/protocols/mcp/src/operator.ts` refuses empty strings, `.`, `..`, and control characters before URL-encoding every path segment.
- **Tests.** `packages/protocols/mcp/test/security.test.ts`.

### DP8: Unbounded `MemoryKv` map in `@haraka/plugin-ban` (Medium)

- **Attack.** Distributed auth failures from many IPv4 addresses or IPv6 /64 prefixes or random usernames grow `MemoryKv.entries` without bound between sweeps (or within the TTL window), exhausting heap memory.
- **Fix.** `createMemoryKv(clock, sweepMs, maxEntries = 100_000)` in `plugins/ban/src/memory-kv.ts` enforces a bounded entry count with FIFO eviction on `set` and `incr`.
- **Tests.** `plugins/ban/test/memory-kv.test.ts`.

### DP9: Unbounded client reply buffers and IMAP `CATENATE` mid-stream size check (Medium)

- **Attack.** A rogue or compromised `clamd`, Unix-socket MTA Hooks scanner, or Redis/Valkey server sends an unbounded stream without a delimiter (or huge `$len`), exhausting MTA memory; an IMAP client uses `APPEND ... CATENATE` with repeated `URL` parts to write past `appendLimit` before the post-loop check fires.
- **Fix.**
  - `plugins/clamav/src/clamav.ts`: cap clamd reply at `64 KiB` (`MAX_REPLY_BYTES`).
  - `plugins/external/src/mtahooks/transport.ts`: enforce `MAX_BODY` (16 MiB) on `ndjsonTransport`'s line buffer.
  - `plugins/ban/src/resp.ts`: enforce `MAX_RESP_BYTES` (16 MiB) on incoming buffer and declared bulk string lengths.
  - `packages/protocols/imap/src/session/session.ts`: enforce `appendLimit` incrementally on every chunk in `#catenate`.
- **Tests.** `plugins/clamav/test/clamav.test.ts`, `plugins/external/test/mtahooks-units.test.ts`, `plugins/ban/test/memory-kv.test.ts`, `packages/protocols/imap/test/security.test.ts`.

### DP10: IMAP shared-mailbox `FETCH` view & malformed percent-encoding handling (Low)

- **Issues.**
  1. `ImapSession.#fetch` passed `this.#st` (own `MailView`) to `fetchResponse` instead of `this.#vs` (the selected mailbox's `MailView`), bypassing the shared `MailView.openPart` boundary.
  2. Unguarded `decodeURIComponent` in `ImapSession.#urlPart`, `parseUrlauth` (`SECTION`/`EXPIRE`), JMAP `/jmap/upload` and `/jmap/download`, and DAV `granteeText` threw `URIError`, answering 500 / `SERVERBUG`.
- **Fix.** Pass `this.#vs` in `#fetch`; guard `decodeURIComponent` in all four parsers/handlers to return proper protocol errors (`BADURL`, `null`, `400`, `403`).
- **Tests.** `packages/protocols/imap/test/security.test.ts`, `packages/protocols/jmap/test/security.test.ts`, `packages/protocols/dav/test/security.test.ts`.

## Checked and sound

- **POP3 (`packages/protocols/pop3`)**: STLS drops buffered plaintext and clears `#user`; pre-auth timer armed once; SASL base64 validated strictly; `AUTH`/`USER`/`PASS` state transitions clean; line limits enforced.
- **ManageSieve (`packages/protocols/managesieve`)**: STARTTLS drops `#buf`; pre-auth literal budget shared across all literals of a command (8 KiB); `PUTSCRIPT` enforces UTF-8, size, and compile checks; `AUTHENTICATE` state machine clean.
- **Sieve `enotify` / `vacation` / `redirect` / `imapsieve`**: `ownFrom` validates single owned address; `notifyScheme` blocks `javascript:`, `data:`, `file:`, `vbscript:` and control characters; `imapsieve` enforces `isOwner`, `store` view scoping, `maxMessageBytes`, and `maxMessagesPerEvent`; `redirect :list` enforces `maxRedirects` and `hasControl`/`validAddress`.
- **Delivery & Mailauth (`packages/services/deliver`, `plugins/mailauth`, `plugins/rspamd`, `plugins/external/policy`, `plugins/plugin-bundled`)**: `Resolver` tracks per-branch cycles and `maxDepth`; `mailauth` v8.1.0 enforces RFC 7208 10-lookup / void-lookup limits and `minBitLength=1024`; `auth_results` strips forged headers matching our `authserv-id` per RFC 8601; `PolicyConnection` bounds replies at 64 KiB; `MilterConnection` bounds packets at 1 MiB and modifications at 64 MiB; `status` plugin enforces `everyHopLocal` and strict queue id regex.
