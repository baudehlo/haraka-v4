# sec-input findings: untrusted input, parsers and resource exhaustion

Scope: every place Haraka v4 reads bytes it does not control — SMTP/LMTP, IMAP, POP3, ManageSieve, HTTP (JMAP, DAV,
auth, admin, MCP, autoconfig), message content (MIME, headers, HTML), iCalendar/vCard, Sieve, remote servers (milter,
policy, MTA Hooks, DNS, S3) — and the CPU, memory and connection budgets an attacker can exhaust.

Attackers: (A) unauthenticated internet client of any listener; (B) authenticated user attacking the server or other
users; (C) anyone who can send a message (content reaches parsers at delivery, in IMAP/JMAP, Sieve and webmail);
(D) a malicious or compromised remote server Haraka talks to.

Severity uses CVSS 3.1 reasoning (vector given). Each finding is fixed for its class at one place, with a test that
covers every site. Findings stay in this repo (no public issues).

## Summary

| ID | Severity | Class | Status |
| -- | -------- | ----- | ------ |
| SI-1 | High (7.5) | Super-linear regular expressions on untrusted input (ReDoS) | Fixed: 43 sites rewritten; gate `test/tools/redos.test.ts` checks every literal |
| SI-2 | High (7.5) | HTTP request bodies read without a bound | Fixed: listener-enforced `HttpMount.maxBodyBytes` |


## SI-1 Super-linear regular expressions on untrusted input (ReDoS) — High

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H = 7.5. One message from any sender stalls the process.
- **Class:** a regular expression whose matching time grows polynomially with its input (typically `[ \t]+$`,
  `<[^>]*>` or `\s*x\s*` tried at every start position, or two adjacent repeats that can share characters), applied to
  text an attacker controls. Node runs regex on the event loop, so one slow match stops every connection of that
  process (SMTP, IMAP, JMAP, HTTP).
- **Demonstration (before the fix):** `htmlToText('<'.repeat(32768))` took 391 ms and grows with the square of the
  input; a text/html part is indexed up to 256 KiB (×4 parts per message, 1 MiB total), so one delivered message cost
  roughly 100 s of blocked event loop at indexing. A header line with 32 Ki tabs before the colon took 518 ms in the
  header parser (`[ \t]+$`); headers may be 1 MiB, about 9 minutes. Both are reached by an unauthenticated SMTP client.
- **Root cause:** regex literals written for well-formed input, with no review of their worst case.
- **Fix (the class):**
  - Gate: `tools/redos/` extracts every regex literal in `packages/*/src` (a small tokenizer over the TypeScript
    source) and checks each with recheck (MIT; automaton analysis plus fuzzing). `test/tools/redos.test.ts` fails on
    any super-linear literal that `tools/redos/accepted.json` does not list with a reason, and on a stale review.
    Run alone: `node tools/redos/check.ts`. New code cannot reintroduce the class unnoticed.
  - Every literal on untrusted input was rewritten to run in linear time (a lookbehind that pins the start of a run,
    `[\s\S]*$` instead of a `.*$` that can fail, or plain string steps), and the three HTML-to-text converters that
    share the shape now use one forward scan (`@haraka/message-index` `htmlToText`, reused by Sieve and MCP; the
    webmail keeps its own browser-side copy with the same scan).
  - The 23 remaining super-linear literals read only trusted, bounded input (config files, code-defined routes, the
    server's own /metrics, S3 responses, DOMPurify output, a base64 of a fixed-size hash); each is listed in
    `tools/redos/accepted.json` with the reason.
- **Residual risk:** regexes built at runtime (`new RegExp(...)`) are outside the gate; Sieve `:regex` runs on re2js
  (linear by construction); the admin and route builders compile code-defined patterns. A literal the tokenizer
  misreads (a regex after `)` or `}` that starts a statement) would be skipped; the test asserts every extracted
  literal compiles, and the current tree has none of that shape.

| Site | Input | Before | Fix | Test |
| ---- | ----- | ------ | --- | ---- |
| message-index `text.ts` htmlToText (3 regexes) | text/html parts of any delivered message | `<[^>]*>`, `<\/?(p…)\b[^>]*>`, `<(head…)…` | one forward scan | message-index/test/index.test.ts `reads HTML in one forward scan` |
| message-index `header.ts` field name | every header line | `[ \t]+$` | `(?<![ \t])[ \t]+$` | gate |
| message-index `date.ts` parseDate | Date header | adjacent `\s*` | whitespace folded first, ` ?` in the pattern; new `dateZone` | index.test.ts `dates` |
| message-index `encoded-word.ts` charset | encoded words in headers | `\*.*$` | `\*[\s\S]*$` | gate |
| haraka `smtp/headers.ts` unfold | header values (plugins, `headers.get`) | `[ \t]+$` | lookbehind | gate |
| imap `engine.ts` command verb | pre-auth command line (64 KiB) | `[{~].*$` | `[{~][\s\S]*$` | gate |
| imap `session/session.ts` CREATE/RENAME | mailbox name | `\/+$` | lookbehind | gate |
| imap `session/fetch.ts` decodeQp | quoted-printable body lines (BINARY) | `[ \t]+$` | lookbehind | gate |
| jmap `mail/body.ts` QP | quoted-printable bodies | `[ \t]+(?=\r?\n\|$)` | lookbehind | gate |
| jmap `mail/compose.ts` rfc5322Date | JMAP `sentAt`/dates | `(?:\.\d+)?(.*)$` | `([\s\S]*)$` | gate |
| mailauth `auth-results.ts` oneLine | DKIM/SPF/DMARC result text from message headers | `\s*\r?\n\s*` | lookbehind | gate |
| sieve `date.ts` originalZone (2) | Date header | trailing `\s*` / comment | `dateZone` from message-index | sieve tests, index.test.ts |
| sieve `interpreter.ts` htmlText (2) | text/html body (`body :text`) | `<[^>]*>` | message-index `htmlToText` | sieve tests |
| store `query.ts` headerZone | Date header (SENT* search) | trailing `\s*(\(.*\))?\s*$` | `dateZone` | store tests |
| store `sharing/service.ts` resolveGrantee | DAV/JMAP grantee href | `(?:[^/]+\/)*?` | split on `/` | store sharing tests |
| dav `scheduling/inbound.ts` alignedFrom | Authentication-Results of inbound iMIP | `\bdkim=pass\b[^;]*?header\.d=` | main replaced it meanwhile with an RFC 8601 resinfo reader (linear per the gate) | dav/test/itip.test.ts (hostile input) |
| outbound `dkim/plugin.ts` domainOfHeader | From/Sender of outgoing mail | trailing comment pattern at every `@` | string steps | outbound dkim tests |
| external `milter/modify.ts`, `mtahooks/plugin.ts` | header values from a milter / MTA Hooks server | `[ \t]+$` | lookbehind | gate |
| groupware `codec/values.ts` parseFloatValue | iCalendar/vCard FLOAT (GEO) from invitations | `\d+\.?\d*` | `\d+(?:\.\d*)?` | gate |
| ban `address.ts` (2) | addresses given to the ban API | `(\d+\.\d+\.\d+\.\d+)$`, `%.*$` | lookbehind, `%[\s\S]*$` | gate |
| onboard `doctor.ts` normPolicy | MTA-STS policy fetched from the domain | `\s*:\s*` | lookbehind | gate |
| mcp `jmap/mail.ts` parseAddress, htmlToText (3) | tool arguments; HTML of messages | lazy name, `<[^>]+>` | string steps; message-index `htmlToText` | mcp/test/mail.test.ts |
| webmail `format.ts` linkify, quoteBlocks, htmlToText (8) | message text and HTML in the browser | `\b[\w.+-]+@`, `(?:>\s?)*(.*)$`, tag regexes | lookbehind, `[\s\S]*`, forward scan | webmail/test/format.test.ts |
| webmail `compose.ts` (4) | quoted original, addresses (reply prefill) | `\s+$`, `(.*?)<`, `(?:>\s?)*`, email shape | `trimEnd`, string steps, unambiguous labels | webmail/test/compose.test.ts |
| webmail `sanitise.ts` CSS `url()` | message CSS | `url\(\s*(['"]?)(.*?)\1\s*\)` | per-quote alternatives with a committed `\s*` | webmail/test/sanitise.test.ts |
| webmail `contacts.ts` complete | typed address field | `\s*$` | `trimEnd` | gate |

## SI-2 HTTP request bodies read without a bound — High

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H = 7.5 (memory exhaustion of the server process, unauthenticated).
- **Class:** an HTTP handler that reads the whole request body (`request.text()`, `json()`, `arrayBuffer()`) before
  any size check. Each mount guarded itself, and some did not:
  - `@haraka/auth` `readBody` (login, password, TOTP, WebAuthn, the admin API, onboard) checked `Content-Length`, then
    read the body unbounded: a chunked body (no Content-Length) of any size was buffered before the 64 KiB check. The
    login route needs no credentials.
  - OAuth `POST /oauth/authorize` read `request.text()` with no limit, before the session check.
  - The operator `POST /api/v1/queue/suspend` read `req.json()` with no limit.
- **Root cause:** body size was each mount's job; the listener handed every mount an unbounded stream.
- **Fix (the class):** the shared HTTP listener (`packages/haraka/src/http.ts`) bounds every body. `HttpMount` gains
  `maxBodyBytes` (default `DEFAULT_MAX_BODY`, 1 MiB). The listener answers 413 to a larger `Content-Length` without
  calling the mount, and the body stream it hands the mount fails once the bytes passed the limit (a chunked body);
  the listener then answers 413 and closes the connection. Mounts that need more declare it: JMAP API
  (`max_size_request`), JMAP upload (`max_size_upload`), DAV (`max_resource_size`, at least the 4 MiB XML limit), MCP
  (`max_request`); auth declares 64 KiB. Mounts keep their own finer checks (JMAP `maxSizeRequest` problem details,
  DAV `max-resource-size`).
- **Tests:** `packages/haraka/test/http-limits.test.ts` (Content-Length over the limit never reaches the mount; a
  chunked body stops at the limit, for the default and a declared limit; bodies at the limit pass).
- **Contract change:** `HttpMount.maxBodyBytes` (optional) in `packages/haraka/src/service.ts`; row in
  docs/wp0/changes.md.
- **Residual risk:** WebSocket messages (JMAP over WebSocket) are bounded by the JMAP WebSocket reader
  (`maxMessageBytes`, 10 MiB); `upgrade` mounts get the raw socket and must bound themselves.
