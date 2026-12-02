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
| SI-4 | High (7.5) | No connection caps on SMTP, LMTP, ManageSieve listeners; IMAP/POP3 per-IP caps bypassed over IPv6 | Fixed: per-listener and per-address caps in the wire driver |
| SI-5 | High (7.5) | SMTP message bodies held in memory without a process-wide bound | Fixed: `max_message_memory` budget, 452 4.3.1 past it |
| SI-6 | High (7.5) | Unbounded literal bytes before authentication (ManageSieve), 16 MB per command (IMAP) | Fixed: one literal budget per command, 8 KiB before authentication |
| SI-7 | Medium (5.3) | SMTP header block re-read per chunk (quadratic in the head up to 1 MiB) | Fixed: scan only the new chunk and 3 bytes before it |
| SI-8 | Medium (5.8) | Outbound tried every MX host and address the recipient domain's DNS listed | Fixed: `mx_address_limit` (RFC 5321 §5.1) |
| SI-9 | Low (3.7) | Milter modifications collected without a bound; packets re-joined per chunk | Fixed: 64 MiB per reply; linear packet reader |
| SI-10 | High (7.5) | Quadratic parsing of repeated iCalendar/vCard parameters and of XML attributes (iMIP from anyone) | Fixed: append in place, sticky parameter regex, Set of attribute names |
| SI-11 | High (7.5) | Regexes compiled at runtime from untrusted or templated patterns: Autodiscover (cubic, unauthenticated), IMAP LIST (exponential), MTA Hooks grants | Fixed: string scan, RE2, greedy glob; the gate now reads `new RegExp` templates |
| SI-12 | Medium (6.5) | One client hanging up cancelled every DNS query of the process | Fixed: an abort stops waiting for its own query only |
| SI-13 | Low (3.7) | POP3 pre-auth timer restarted by every command; ManageSieve had none | Fixed: armed once at the greeting (POP3, ManageSieve 60 s) |
| SI-14 | Medium (5.3) | No limit on recipients per SMTP transaction | Fixed: `max_recipients` 1000, then 452 4.5.3 |
| SI-3 | Low (4.3) | JMAP methods that ignored `maxObjectsInGet`/`maxObjectsInSet` | Fixed: checked once in dispatch for every method |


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
  - Gate: `tools/redos/` extracts every regex literal in package `src/` (a small tokenizer over the TypeScript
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
- **Fix (the class):** the shared HTTP listener (`packages/kernel/haraka/src/http.ts`) bounds every body. `HttpMount` gains
  `maxBodyBytes` (default `DEFAULT_MAX_BODY`, 1 MiB). The listener answers 413 to a larger `Content-Length` without
  calling the mount, and the body stream it hands the mount fails once the bytes passed the limit (a chunked body);
  the listener then answers 413 and closes the connection. Mounts that need more declare it: JMAP API
  (`max_size_request`), JMAP upload (`max_size_upload`), DAV (`max_resource_size`, at least the 4 MiB XML limit), MCP
  (`max_request`); auth declares 64 KiB. Mounts keep their own finer checks (JMAP `maxSizeRequest` problem details,
  DAV `max-resource-size`).
- **Tests:** `packages/kernel/haraka/test/http-limits.test.ts` (Content-Length over the limit never reaches the mount; a
  chunked body stops at the limit, for the default and a declared limit; bodies at the limit pass).
- **Contract change:** `HttpMount.maxBodyBytes` (optional) in `packages/kernel/haraka/src/service.ts`; row in
  docs/wp0/changes.md.
- **Residual risk:** WebSocket messages (JMAP over WebSocket) are bounded by the JMAP WebSocket reader
  (`maxMessageBytes`, 10 MiB); `upgrade` mounts get the raw socket and must bound themselves.

## SI-3 JMAP object limits not enforced by every method — Low

- **CVSS 3.1:** AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:N/A:L = 4.3 (an authenticated user makes one request do up to
  `maxSizeRequest` worth of work; the server stays up).
- **Class:** RFC 8620 §5.1/§5.3/§5.4 limits (`maxObjectsInGet`, `maxObjectsInSet`) were checked inside each method's
  argument reader. `SieveScript/get`, `SieveScript/set`, `PushSubscription/get` and `PushSubscription/set` did not
  call it and accepted any number of ids (a 10 MB request carries about a million).
- **Fix:** `dispatch.ts` checks the standard arguments of every call after result references resolve, before the
  handler runs: `/get` `ids` and `/parse` `blobIds` against `maxObjectsInGet`; `/set` create+update+destroy, `/copy`
  create and `Email/import` emails against `maxObjectsInSet`. The per-method checks stay as defence in depth.
- **Tests:** `packages/protocols/jmap/test/object-limits.test.ts` walks the server's whole method table and sends each method
  501 objects; every one answers `requestTooLarge`, so a method added later is covered without a new test.
- **Checked and sound:** `maxCallsInRequest` (dispatch), `maxSizeRequest` (body reader, now also the listener),
  `maxConcurrentRequests`, upload size, WebSocket message size (10 MiB), result-reference `*` flattening (a huge
  flattened list now meets the same limit).

## SI-4 Connection floods: no caps on most listeners, per-IP caps bypassable over IPv6 — High

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H = 7.5.
- **Class:** the number of open connections, and of connections from one client, on a TCP listener. The SMTP, LMTP
  and ManageSieve listeners had no cap at all; IMAP and POP3 capped sessions per exact IP inside the session, after
  the TLS handshake, so an IPv6 client rotating through its /64 (2^64 addresses) was never capped, and every refused
  connection still cost a full handshake. With message bodies held in memory (25 MB each) an unauthenticated client
  could open connections until the process ran out of memory or file descriptors.
- **Root cause:** each protocol counted (or did not) on its own, too late, keyed by exact address.
- **Fix (the class):** the wire driver's listener — the one place every TCP connection of every protocol is accepted —
  enforces `DriverOptions.connections`: a cap per listener (counting connections still in PROXY or TLS setup) and a
  cap per client address, read after the PROXY header (the real client) and before the TLS handshake. IPv6 addresses
  count by their /64 (`addressKey`). Over a cap the protocol's `refuse()` bytes are written in plaintext and the
  socket closed (SMTP/LMTP `421 4.7.0`, IMAP `* BYE [UNAVAILABLE]`, POP3 `-ERR [SYS/TEMP]`, ManageSieve
  `BYE (TRYLATER)`); implicit TLS listeners close silently. Every service listener (`[listener:*]` in smtp.ini and
  the other services' ini files) takes `max_connections` (default 2000) and `max_connections_per_ip` (default 100).
  The IMAP and POP3 `sessions_per_ip` policies stay as finer, protocol-level limits. The shared HTTP listener gets
  the same caps (`http.ini [main] max_connections` 2000, `max_connections_per_ip` 500, IPv6 by /64; over it the
  socket is closed before TLS); Node's own `headersTimeout` (60 s) and `requestTimeout` (300 s) bound slow headers
  and bodies there.
- **Tests:** `packages/protocols/wire/test/driver.test.ts` `connection caps` (per address with refusal and release, listener
  cap counting setup, PROXY clients by their own address, IPv6 /64, release after a failed TLS handshake,
  `addressKey`); `packages/kernel/haraka/test/connection-caps.test.ts` (SMTP 421 end to end from `smtp.ini`);
  `packages/protocols/managesieve/test/service.test.ts` (TRYLATER through createServer and managesieve.ini);
  `packages/protocols/imap/test/session.test.ts` (BYE before a session starts); `packages/protocols/pop3/test/service.test.ts`;
  `packages/kernel/haraka/test/http-limits.test.ts` `HTTP connection caps`.
- **Residual risk:** an attacker with many /64s (or IPv4 addresses) can still fill a listener's total cap; slowloris
  (one byte per idle period) keeps a slot until the idle timeout (SMTP 5 min, IMAP pre-auth 60 s); per-address caps
  bound what one client holds. Memory per SMTP connection is bounded separately (SI-5, next).

## SI-5 SMTP message bodies in memory without a process-wide bound — High

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H = 7.5.
- **Class:** memory held per connection for message content. `MessageBody` keeps DATA/BDAT chunks in memory until
  the transaction ends (spooling to disk is not built; v3 spooled). `max_message_bytes` (25 MB) bounds one message,
  nothing bounded the sum: a client streaming maximum-size messages on many connections (from many addresses, SI-4
  residual) grows the process by 25 MB per connection until it is killed, taking every session of the process down.
- **Fix:** `BodyBudget` (`packages/kernel/haraka/src/smtp/body.ts`), one per process, shared by every SMTP listener
  (`smtp.ini [main] max_message_memory`, default 512 MB). Each DATA/BDAT chunk takes from it before it is kept;
  a chunk that does not fit stops keeping the body and the transaction ends with `452 4.3.1 Insufficient system
  storage` (RFC 3463: a temporary failure; the sender retries). The bytes are given back in `#endTransaction`, the one
  place every transaction ends (queued, refused, reset, connection lost).
- **Tests:** `packages/kernel/haraka/test/connection-caps.test.ts` `message memory budget` (452 over the budget; the refused,
  the accepted and the dropped-mid-DATA transactions all give their bytes back).
- **Residual risk:** the budget counts kept body bytes, not the copies plugins make (`bytes()`, legacy
  `parse_body`); spooling to disk above a threshold remains the long-term fix (recorded in `MessageBody`).

## SI-6 Literal bytes buffered before authentication — High (ManageSieve), Medium (IMAP)

- **CVSS 3.1:** ManageSieve AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H = 7.5 where port 4190 is reachable (the default
  listener is loopback); IMAP AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L = 5.3.
- **Class:** the bytes a client can make a line protocol hold for one command through literals (`{n}`, `{n+}`),
  before it has authenticated.
  - ManageSieve checked each literal against `maxLiteralBytes` (257 KiB) but not their sum: a command may carry as many
    literals as its 8 KiB of line text can announce, about 900. Measured: one unauthenticated `AUTHENTICATE` with 400
    literals held 100 MB, while `buffered` (the wire driver's backpressure signal) stayed 0.
  - IMAP buffered up to 64 literals of 256 KiB each (16 MB) for any command, also before LOGIN.
- **Fix:** both engines count all literals of a command against one budget, and before authentication that budget is
  8 KiB (`PRE_AUTH_LITERAL_MAX`, enough for a password or a SASL response): ManageSieve in its engine
  (`literal-too-large`, answered `NO (QUOTA/MAXSIZE)`, the bytes skipped unread), IMAP in the session's literal
  decision (`NO [LIMIT]`, the sync literal never invited). Authenticated, ManageSieve allows one script's worth per
  command; IMAP keeps its framer limits (64 literals, APPENDLIMIT, streaming above 256 KiB).
- **Tests:** `packages/protocols/managesieve/test/engine.test.ts` `counts every literal of a command against one budget`;
  `packages/protocols/imap/test/session.test.ts` `refuses a literal over 8 KiB before authentication`.
- **Also checked, sound:** COMPRESS=DEFLATE bombs: 512 MB inflated from about 0.5 MB on one authenticated IMAP
  connection grew the process by about 100 MB (client included) and was answered `line-too-long`; the inflater pauses
  with the engine's read high-water mark and the IMAP framer skips an overlong line without keeping it.
- **Checked and sound:** POP3 has no literals and caps lines (`max_line`, `max_auth_line`); SMTP caps command lines
  (512) and SASL lines (12288, RFC 4954); the IMAP framer caps lines (64 KiB), literals per command (64) and refuses
  non-synchronizing literals over 4096 bytes under LITERAL-.

## SI-7 SMTP header block re-scanned on every chunk — Medium

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L = 5.3 (CPU per connection; an unauthenticated client).
- **Class:** incremental parsing that re-reads what it already read. Until the blank line after the header block
  arrives, `MessageBody.push` concatenated every chunk so far (up to 1 MiB) and searched it again, so a header block
  sent in small TCP segments cost the square of its size: 1 MiB in 64-byte chunks is about 8 GB of copying.
- **Fix:** `#findSeparator` searches only the new chunk plus the 3 bytes kept from the previous one (a CRLFCRLF can
  span chunks); the head is joined once, when the separator is found.
- **Tests:** `packages/kernel/haraka/test/units.test.ts` `finds the blank line one byte at a time, and scans a long header
  block in linear time` (byte-by-byte, a separator split across chunks, 1 MiB of 64-byte chunks, a blank line past
  the 1 MiB limit).
- **Checked and sound:** the SMTP engine's DATA scanner (one pass per chunk, carries at most a CR or a line-start dot),
  dot-unstuffing and the end-of-data terminator, the bare-LF rule (`\n.\r\n` cannot end DATA: smuggling regression
  tests in `packages/protocols/smtp/test`), BDAT chunk accounting, 8 KiB cap on bytes pipelined after end of data, early
  talkers, the 512-octet command line and 12288-octet SASL line limits.

## SI-8 Outbound delivery driven without a bound by the recipient domain's DNS — Medium

- **CVSS 3.1:** AV:N/AC:L/PR:L/UI:N/S:C/C:N/I:N/A:L = 5.8. Anyone who can make the server send to a domain they
  control (a user, a Sieve redirect or vacation reply, a bounce) chooses the MX list.
- **Class:** work whose size a remote DNS zone decides. The SMTP transport looked up every MX host of the
  destination (A and AAAA each) and dialled every address of each, in one attempt, and again on every retry for five
  days. A zone with hundreds of MX names and dozens of addresses each turned one queued message into thousands of DNS
  queries and port-25 connections to addresses the attacker picked (third parties included), each holding a delivery
  slot for up to the 30 s connect timeout. Loopback, private and link-local addresses were already filtered.
- **Fix:** `outbound.ini [main] mx_address_limit` (default 10; RFC 5321 §5.1 asks for a configurable limit and at
  least two addresses): the transport looks up at most that many MX hosts and dials at most that many addresses per
  attempt, then defers.
- **Tests:** `packages/services/outbound/test/transport.test.ts` `stops after mx_address_limit hosts and addresses` (31 MX
  hosts: 3 dials with the limit, all 31 and delivery without).
- **Checked and sound:** the SMTP client caps reply lines (4096 octets) and lines per reply, and each stage has an
  absolute deadline (greeting, command, end of data), so a slow malicious MX cannot hold a connection; MTA-STS
  policies are read up to 64 KiB with a content-type check; MX answers that are Null MX or NXDOMAIN fail fast.

## SI-9 Replies from a malicious milter held without a bound — Low

- **CVSS 3.1:** AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:L = 3.7 (the milter is configured by the operator; the attacker
  must control or impersonate it).
- **Class:** bytes a remote server's reply makes the client hold. The milter client collected end-of-message
  modifications (each packet up to 1 MiB) with no limit on their number, each one re-arming the reply timer; and
  `PacketReader` re-joined the whole buffer on every chunk, so one 1 MiB packet in small pieces cost quadratic copying.
- **Fix:** at most 64 MiB of modification data per end-of-message reply (`MAX_MODIFICATION_BYTES`), past it the
  connection is dropped (the message gets the milter's `on_error` outcome, a 4xx by default); the reader joins chunks
  only once a whole packet has arrived.
- **Tests:** `plugins/external/test/milter.test.ts` `drops a milter whose modifications pass 64 MiB`;
  `plugins/external/test/units.test.ts` `frames and reassembles packets across chunks` (a 512 KiB packet in 1 KiB
  pieces).
- **Checked and sound (same class):** Postfix policy replies (64 KiB), MTA Hooks responses (16 MiB, then the request
  is destroyed), MTA-STS policies (64 KiB, text/plain only), outbound SMTP replies (4096-octet lines, a line count
  limit, per-stage deadlines). **Residual:** rspamd, ClamAV and OIDC discovery responses are read whole, bounded only
  by their timeouts; all three are operator-configured backends.

## SI-10 Quadratic work per repeated token in the iCalendar, vCard and DAV XML parsers — High

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H = 7.5 for iCalendar (an iMIP invitation from any sender is parsed
  at delivery); the DAV XML part needs a DAV login (PR:L, 6.5).
- **Class:** a loop over the tokens of one line or tag that does work proportional to what it already read.
  - Content lines: each parameter's name was matched on `raw.slice(i)` (a copy of the rest of the line), and
    `jcalParams` merged a repeated parameter name by copying its whole list. Measured: one 1 MB line of `;P=1`
    repeated took 98 s to parse as iCalendar and 68 s as vCard; it now takes 74 ms and 94 ms.
  - DAV XML: each attribute was checked against every earlier one of its tag; 40,000 attributes (390 KB of a 4 MiB
    body) took 5.4 s.
- **Fix:** a sticky regex matched at the cursor; one list per parameter name, appended in place; a Set of the tag's
  attribute names.
- **Tests:** `packages/storage/groupware/test/codec-icalendar.test.ts` `reads a line with 100,000 parameters in linear time`;
  `packages/protocols/dav/test/xml.test.ts` `checks duplicate attributes in linear time`.
- **Checked and sound:** folded lines, nested components (20,000 deep), 50,000 components, long escapes and lists,
  unterminated quotes; DAV XML refuses DOCTYPE and every entity but the predefined five and character references (no
  XXE, no expansion bombs), caps nesting at 64 and bodies at 4 MiB. The RRULE engine bounds each expansion (2,000,000
  steps, a 100,000 instance limit, impossible rules skipped); the worst object found costs about 1.5 s
  (`FREQ=SECONDLY` with 300 overrides, or every BYxxx list at its maximum).
- **Residual risk:** that 1.5 s per object is CPU one iMIP message can still ask for; a per-message budget across the
  parse (instead of per expansion) would lower it.

## SI-11 Regular expressions built at runtime — High

- **CVSS 3.1:** Autodiscover AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H = 7.5; IMAP LIST AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:N/A:H
  = 6.5; MTA Hooks AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:L = 3.7 (the hook server is operator-configured).
- **Class:** `new RegExp(...)` patterns, which the SI-1 gate did not see.
  - `POST /autodiscover/autodiscover.xml` (no login) matched each field with
    `<(?:\w+:)?NAME>\s*([^<]*?)\s*</(?:\w+:)?NAME>`: cubic in a run of white space. Measured 1.4 s for 2,000 tabs and
    11 s for 4,000; the 64 KiB body allows about 64,000, i.e. hours of a blocked event loop per request.
  - IMAP `LIST`/`LSUB` turned the client's pattern into a backtracking regex (`*` → `.*`): `*a*a…*a*b` (40 stars)
    against a mailbox the same user named with 200 `a`s needs about 10^50 steps.
  - MTA Hooks grant and `values` wildcards (`*` → `.*`) had the same shape.
- **Fix:** Autodiscover reads each element by a scan from the start tag to the next `<`; IMAP matches LIST patterns
  with RE2 (`re2js`, MIT, already used by Sieve; linear time; a pattern RE2 refuses as too large matches nothing);
  the MTA Hooks wildcard is a greedy left-to-right search of its literal pieces.
- **Gate extended:** `tools/redos/extract.ts` now also reads `new RegExp('…')` and `` new RegExp(`…`) `` patterns,
  each `${…}` read as `x`, so a templated pattern like the Autodiscover one is checked by recheck too. Patterns built
  piece by piece in code (as IMAP's was) stay outside it.
- **Tests:** `packages/services/autoconfig/test/formats.test.ts` `POX requests…` (60,000 tabs); `packages/protocols/imap/test/session.test.ts`
  `matches LIST patterns in linear time`; `plugins/external/test/mtahooks-units.test.ts` (hostile wildcard);
  `test/tools/redos.test.ts` (templated patterns are extracted).

## SI-12 One aborted DNS lookup cancelled every lookup of the process — Medium

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:L = 6.5.
- **Class:** cancellation scoped wider than its owner. The default DNS service (`packages/kernel/haraka/src/dns.ts`) is one
  `node:dns` `Resolver` for the whole server; a lookup given an `AbortSignal` (every session passes its own, which fires
  when the client disconnects) called `resolver.cancel()` on abort, which ends *all* outstanding queries of that
  resolver with `ECANCELLED`. A client that connects and hangs up while its rDNS or DNSBL lookups run fails the
  concurrent DNS checks of every other session: legitimate mail is tempfailed, and checks that treat a DNS failure as
  "not listed" (DNSBL, SPF temperror) are skipped for a spammer's session that another connection keeps cancelling.
- **Fix:** an abort rejects that lookup's promise (with the signal's reason) and leaves the query to end by the
  resolver's own timeout; no other query is touched.
- **Tests:** `packages/kernel/haraka/test/units.test.ts` `an aborted lookup leaves the other queries of the shared resolver
  running` (a real `Resolver` against a silent UDP server: the other lookup ends `DNS_ETIMEOUT`, not `ECANCELLED`;
  fails on the old code).
- **Checked and sound:** TXT answers are joined per record and parsed by the SPF/DKIM/DMARC libraries with their own
  lookup limits (RFC 7208 §4.6.4: 10 DNS-querying terms); CNAME chains are followed by the system resolver, not by
  Haraka; MX answers are now bounded per attempt (SI-8).

## Areas checked and found sound

- **MIME parser (message-index):** depth 64, 5,000 parts, 1 MiB header per part, decoded text kept up to 256 KiB per
  part and 1 MiB per message. Measured on hostile 1 MB inputs: 131,072 header lines 0.5 s, one header folded 262,144
  times 0.37 s, 70,000 encoded words 0.22 s, 200,000 addresses 0.27 s, 200,000 nested comments 16 ms, 64 nested
  multiparts with 100,000 boundary lines 0.1 s, 6,000 parts 0.1 s, 50,000 RFC 2231 continuations 63 ms, garbage
  base64 and quoted-printable a few ms. All linear. **Residual:** about 0.5 s per MiB of header fields, since every
  part's header is parsed.
- **PROXY protocol:** only from trusted CIDRs (others are closed before any byte is read), a 30 s header timeout, v1
  at most 107 bytes, v2 at most 16 + 65,535 bytes; the connection caps count the real client from the header.
- **XCLIENT:** only from `[xclient] hosts`; a second XCLIENT is checked against the address the first one set (no
  chaining); NAME, HELO and LOGIN lose control characters; the transaction is reset.
- **Path traversal:** blob-fs refuses any id but 64 hex digits; blob-pack and the queue map ids through their
  catalogs; static assets (webmail, admin UI) are read into a map at start and requested names with `..`, `.`, `\`
  or NUL are refused; DKIM keys are read from a directory listing; config and plugin names come from operator files.
- **Sieve:** 250,000 steps, 8 nested includes, 4 redirects, 64 actions, 64 KiB variables, `:regex` and `:matches`
  on RE2 with a 4 KiB pattern cap, vacation skips auto-submitted, list and bulk mail and robot senders.

## SI-13 POP3 pre-auth deadline restarted by every command — Low

- **CVSS 3.1:** AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:L = 3.7 (bounded by the connection caps).
- **Class:** the lifetime of an unauthenticated session. IMAP arms its 60 s pre-auth timer once; POP3 cleared it on
  every command line and set it again after each reply, so `CAPA` every 50 s kept an unauthenticated session (and its
  slot under `sessions_per_ip` and the listener caps) open forever.
- **Fix:** the POP3 engine arms `pre-auth` once at the greeting; commands and STLS no longer clear or restart it
  (the handshake runs inside the deadline); `authenticated` swaps to the autologout timer as before.
- ManageSieve had no pre-auth deadline at all (only the listener's per-read idle timer): its engine now arms
  `pre-auth` (60 s, `EngineOptions.preAuthMs`) with the greeting and clears it on a successful AUTHENTICATE; the
  session answers the timeout with BYE.
- **Tests:** `packages/protocols/pop3/test/engine.test.ts` `commands do not extend the pre-auth deadline` and the STLS test;
  `packages/protocols/managesieve/test/engine.test.ts` `arms the pre-auth deadline once`.
- **Residual:** SMTP (an MX takes mail without login) relies on its per-read idle timer (5 min); the per-address
  connection caps bound what one client holds.

## SI-14 Unbounded recipients per SMTP transaction — Medium

- **CVSS 3.1:** AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L = 5.3.
- **Class:** per-transaction state an unauthenticated client grows. The SMTP engine supports RFC 9422 `RCPTMAX`, but
  the server passed no limits, so one transaction could pipeline any number of `RCPT TO` (each a directory lookup and
  per-recipient state, then a queue item and delivery fan-out of that size).
- **Fix:** `smtp.ini [main] max_recipients` (default 1000, as Postfix's `smtpd_recipient_limit`; RFC 5321
  §4.5.3.1.8 asks for at least 100) feeds the engine's `RCPTMAX`: past it, `452 4.5.3 Too many recipients`
  (RFC 5321 §4.5.3.1.10), and the client sends the rest in another transaction.
- **Tests:** `packages/kernel/haraka/test/connection-caps.test.ts` `recipients per transaction`.
