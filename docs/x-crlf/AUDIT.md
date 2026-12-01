# x-crlf audit: untrusted data written into line- and delimiter-based formats

Scope: every place where data from a client, a message, a header, an event, a contact, DNS or a directory is written
into a line protocol, a delimiter-based format or a generated mail header. Started from the private advisory against
Haraka v3 3.4.2 `auth_vpopmaild` (CR/LF in SMTP AUTH credentials injects vpopmaild commands); keep it in this repo.

Shared rules (one place each):

- `@haraka/core` `line-safe.ts`: `hasControl` (C0, DEL, C1), `assertLineSafe` (line-protocol tokens),
  `assertHeaderField` (a field name, and a value that breaks lines only as folding). Both throw `UNSAFE_VALUE`.
- SASL: `Authenticator.refuseControls` for every mechanism and protocol.
- SMTP/LMTP client: `formatCommand`. Message headers: `HeaderEditor` (`Headers.add/prepend/insert`).
- RFC 2047 decoding: `decodeWords` never returns CR, LF or NUL. iCalendar/vCard: `foldLine`. Milter: `cstrings`.

Paths are under `packages/`. Tests run with `node --test <file>`.

| Site | Untrusted input | Sink | Verdict | Test |
| ---- | --------------- | ---- | ------- | ---- |
| vpopmaild `slogin` | SMTP AUTH login, password | vpopmaild line protocol (`plugin-bundled/src/vpopmaild.ts`) | **Fixed.** Control character or space in either: login fails before connecting; `lookup` returns null | plugin-bundled/test/vpopmaild.test.ts |
| SASL (every mechanism, IMAP LOGIN, POP3 USER/PASS, ManageSieve, web login) | login, password, authzid | directory backends, ban keys, logs | **Fixed.** `Authenticator.refuseControls`: `malformed`, counted against the IP | auth/test/control-chars.test.ts (SMTP, IMAP, POP3, ManageSieve, ban), auth/test/sasl.test.ts |
| v3 copy `legacy/plugins/auth/auth_vpopmaild.js` | config/plugins name | plugin loader fallback dir | **Fixed (removed).** `auth/./auth_vpopmaild`, `Auth/auth_vpopmaild` (case-insensitive FS) etc. loaded it; it was never asked for AUTH (the session answers AUTH natively, 504 without a SASL service) but advertised `AUTH PLAIN LOGIN` | plugin-bundled/test/vpopmaild.test.ts `no spelling…` |
| auth_proxy / auth_bridge | login, password | remote SMTP AUTH | Safe: PLAIN/LOGIN responses are base64; SASL refuses controls first; command lines guarded (next row) | outbound client AUTH via smtp/test/client.test.ts |
| SMTP/LMTP client (outbound, smtp_forward, smtp_proxy, lmtp, auth_proxy) | envelope addresses, params, HELO, XCLIENT, AUTH responses | `formatCommand` in `smtp/src/client-engine.ts` | **Fixed (defence in depth).** `assertLineSafe` on every command line and AUTH response, before engine state changes | smtp/test/client.test.ts `refuses a command…` |
| JMAP EmailSubmission envelope | mailFrom/rcptTo email, parameters (JSON) | outbound queue → MAIL/RCPT | **Fixed.** A `*@domain` owner could send `x\r\nRSET\r\nMAIL FROM:<ceo@…>\r\nz@domain` (passed `maySendAs`, queued). Now: mailFrom must be an address or empty, rcpt emails exclude controls (`invalidRecipients`), parameters must be esmtp-keyword/esmtp-value | jmap/test/submission-envelope.test.ts |
| Outbound MAIL/RCPT parameters | queue item mailParams/dsn | MAIL/RCPT | Safe: rebuilt from validated fields (`mailParams`, `rcptParams`); ENVID/ORCPT xtext-encoded | existing smtp client-policy tests |
| SMTP server replies | plugin reply text | SMTP reply lines | Safe: `formatReply` splits line breaks into continuation lines | existing smtp tests |
| SMTP server command parser | client lines | session state, headers, logs | Safe: HELO host and paths refuse controls; params refuse controls | existing smtp parser tests |
| XCLIENT (server) | NAME, HELO, LOGIN | headers, logs | Safe: controls stripped (v3 GHSA fix) | existing smtp xclient tests |
| HeaderEditor (`haraka/src/smtp/headers.ts`) | plugin, milter, rspamd, policy, MTA Hooks values | message header block | **Fixed.** `add`/`prepend`/`insert` call `assertHeaderField`: field name must be ftext; value may break lines only as folding. Before: `render()` turned a bare LF into CRLF, so `yes\nBcc: x` became a header | haraka/test/units.test.ts `add, prepend and insert refuse…` |
| Milter | header names/values, macro values (rDNS, auth, HELO) | NUL-terminated fields (`cstrings`) | **Fixed.** A NUL in a value (headers may hold one) becomes a space; it shifted the fields, so a value could name a macro | external/test/units.test.ts `a NUL inside a value…` |
| Postfix policy delegation | sasl_username, helo, addresses, … | `name=value\n` lines | Safe: `encodeRequest` turns CR/LF runs into a space; keys are fixed | external/test/policy.test.ts |
| LDAP directory | login, address, member DN | RFC 4515 filters (ldapts, BER) | Safe: `escapeFilterValue` on every filled value; binds use the DN the search returned; empty passwords refused (RFC 4513 §5.1.2) | auth/test/ldap.test.ts `filter injection (RFC 4515)` |
| IMAP responses | mailbox names, strings, resp-text, flags, ID, METADATA | IMAP wire (`imap/src/encoder/writer.ts`) | Safe: `string()` sends a literal for CR/LF/NUL; `text()` turns them into spaces; flags are validated atoms (`store/src/flags.ts`); mailbox names with controls are refused by the store (`store/src/names.ts`) | imap/test/encoder.test.ts `strings: quoted, literal…` |
| ManageSieve responses | script names, text, codes | `managesieve/src/encode.ts` | Safe: `encodeString` uses a literal for NUL/CR/LF; atoms and codes are server constants | managesieve/test (encode) |
| POP3 responses | reply text, UIDL/LIST lines | `pop3/src/encoder.ts` | Safe: texts are constants and numbers; command names come from the parser's fixed set; UIDL is `uidvalidity.uid` | pop3 tests |
| DSN (outbound) | recipient, diagnostic text, ENVID, ORCPT, remote MTA | multipart/report | Safe: `clean()` turns every `\p{Cc}` run into a space | outbound dsn tests |
| MDN/send (JMAP) | original Subject, Disposition-Notification-To, client subject/reportingUA/extensionFields | multipart/report headers | Safe: client fields refuse CR/LF; decoded headers have controls dropped by the reader; now also `encodeText`/`encodePhrase` (next row) | jmap/test/mdn.test.ts `a decoded Subject…` |
| JMAP Email/set compose | subject, display names, raw header values, part names | message header block (`jmap/src/mail/compose.ts`) | Safe for CR/LF (each form checks). **Fixed:** NUL and other controls in Text and phrases went out raw; `encodeText`/`encodePhrase` now use encoded words for any control character | jmap/test/compose.test.ts `a control character in a Subject…` |
| RFC 2047 decoding (`message-index/src/encoded-word.ts`) | encoded words in any header of a received message | every reader that writes a decoded value again (Sieve vacation/notify References, MDN, JMAP) | **Fixed.** `decodeWords` decoded `<=?UTF-8?Q?a=0D=0ABcc:x?=@y>` to a value with CRLF; a decoded CR, LF or NUL now becomes a space | message-index/test/header-params.test.ts |
| Sieve vacation and notify | original Subject/Message-ID/References, `:from`, `:subject`, mailto URI `cc`/`to` (Sieve variables can carry message text) | response message headers, envelope | **Fixed.** Values went through `encodeHeaderValue` (controls stripped), but Message-ID/References were written decoded, and `addressesOf` returned `"c\r\nBcc: v"@x` from a mailto `cc`. `addressesOf` drops addresses with controls; `fieldValue` removes every CR/LF | sieve/test/runner.test.ts `a line break from the message…` |
| Sieve redirect | redirect address (script, variables) | outbound queue envelope | Safe: `validAddress` excludes whitespace; NUL stopped by the SMTP client guard | sieve tests; smtp/test/client.test.ts |
| iCalendar / vCard serialisation (`groupware/src/codec`) | event and contact data from JMAP (JSCalendar/JSContact JSON), CalDAV/CardDAV, the directory | .ics / .vcf content lines (CalDAV, iMIP, exports) | Text values were escaped (`escapeText`), but URI, cal-address and unknown values, parameter values (`encodeCaret` misses CR) and component names were written raw. **Fixed:** `foldLine`, the one writer of every content line (BEGIN/END now too), refuses a control character other than TAB with `GW_INVALID_DATA` (JMAP maps it to a SetError); parsing already refused them | groupware/test/codec-icalendar.test.ts `refuses to write a content line…` |
| iMIP invitations (`dav/src/scheduling/scheduler.ts`) | event SUMMARY, attendee/organizer addresses | invitation mail headers, envelope | Subject: CR/LF became spaces, other controls an encoded word (safe). **Fixed:** From/To/Sender addresses are checked with `assertLineSafe` (an ATTENDEE `mailto:` only had to contain `@`) | dav/test/itip.test.ts `refuses an address with a line break…` |
| v3 shim `transaction.add_header` / `Header.add`/`add_end` (`haraka/src/legacy/compat.ts`) | v3 plugin values (results text, scanner output) | header block | **Fixed.** Line breaks were folded only when CRLF/LF; a bare CR passed. Every remaining CR, LF or CRLF now becomes a fold (`foldBreaks`); other controls are refused by HeaderEditor (plugin crash → DENYSOFT) | haraka/test/units.test.ts `reads and edits the v4 header list…` |
| Logs (`core/src/runtime/logger.ts`) | any logged text (usernames, HELO, addresses, error messages) | text / logfmt log lines | **Fixed.** The text sink split messages on LF/CRLF only and appended an error message unsplit, so a bare CR or an error message with LF wrote a line without the connection id; logfmt did not escape CR. Now every CR, LF or CRLF starts a new line with the id; logfmt escapes `\r`. JSON is safe. The v3 logger already escaped them | core/test/runtime.test.ts `a CR, LF or CRLF in a message…` |
| Redis/Valkey (ban KV, notify) | ban keys (usernames, IPs), notify payloads | RESP2 | Safe: every argument is a length-prefixed bulk string | ban/notify tests |
| NDJSON transports (MTA Hooks socket, notify IPC, store-sqlite RPC) | message data, events | one JSON document per line | Safe: `JSON.stringify` escapes line breaks | existing tests |
| rspamd | HELO, auth user, rcpts, IP | HTTP request headers (`fetch`) | Safe: the values are validated upstream, and undici's `Headers` throws on CR/LF/NUL (plugin crash → DENYSOFT) | existing rspamd tests |
| Authentication-Results / Received-SPF | SPF/DKIM/ARC/DMARC result text | header block | Safe: `oneLine` removes line breaks; bare CR cannot reach a header (DATA rejects or normalises bare CR/LF); HeaderEditor refuses anything left | mailauth tests; haraka/test/units.test.ts |
| Received (session) | HELO, rDNS, envelope-from, TLS cipher | Received header | Safe: HELO and paths refuse controls at the parser; XCLIENT NAME/HELO stripped; rDNS from c-ares (escapes non-printable bytes); HeaderEditor refuses anything left | smtp parser tests; units.test.ts |
| TLS-RPT mail (`outbound/src/tls-rpt-send.ts`) | `rua=mailto:` from the remote domain's TXT record (percent-decoded) | report mail To header (DKIM-signed), envelope | Safe: `envelopeAddress` (RFC 5321 parser) rejects CR/LF; now parsed before the message is built, so the guarantee does not depend on order | outbound/test/tls-rpt-send.test.ts `never mails a report…` |
| JMAP push WebSocket handshake | Sec-WebSocket-Protocol | HTTP response head | Safe: the protocol echoed is one of the server's own | jmap push tests |
| HTTP responses (JMAP download names, admin API, webmail) | file names, header values | HTTP headers | Safe by platform: Node `setHeader` throws `ERR_INVALID_CHAR` on CR/LF | n/a |
| Directory admin (SQL) | principal names, addresses (admin API, CLI) | directory rows → logins, headers | Safe: names refuse whitespace and NUL, addresses whitespace (`directory/sql.ts`) | auth directory tests |
| Webmail filter rules → Sieve | rule values, mailbox names, redirect address, rule name | Sieve script | Safe: strings quoted per RFC 5228 §2.4.2 (`quote`), the rule is a `JSON.stringify` comment line | webmail sieve-rules tests |
| Autoconfig / Autodiscover | email address from the request | XML | Safe: `escapeXml` | autoconfig tests |
| Webmail compose, MCP mail tools | user input | JMAP Email/set, EmailSubmission/set | Safe: they go through the JMAP rows above; webmail's forward header block is body text | jmap tests |

## Not covered

- vpopmaild's handling of spaces in passwords was not checked against a real vpopmaild (GPL source, clean-room); see
  DECISIONS.md D3.
- `Authentication-Results` `oneLine` does not strip NUL; a message with NUL in a DKIM tag makes HeaderEditor refuse
  the field, so the policy fails (DENYSOFT for that message only).
