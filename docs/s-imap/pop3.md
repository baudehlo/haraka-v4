# POP3 (`@haraka/pop3`)

## What was built

`packages/protocols/pop3`, private, MIT. Depends on `@haraka/{auth,config,core,store,wire}`; `haraka` is a dev dependency for the
`ServiceFactory` type only.

| File | What |
| --- | --- |
| `src/ast.ts` | command AST, parse error, reply and response-code types |
| `src/parser.ts` | `parseCommand(line)`: one line → typed command or `{ kind: 'unknown-command' \| 'syntax' }` |
| `src/encoder.ts` | `+OK`/`-ERR [CODE]` lines, multi-line lists, `+ base64` challenges; `dotStuff()` and `topLines(n)` TransformStreams |
| `src/engine.ts` | `Pop3Engine`, a sans-IO `Engine<Pop3Input, Pop3Event>`: CRLF framer with line limits, AUTH mode, STLS, timers |
| `src/session.ts` | `Pop3Session`: AUTHORIZATION → TRANSACTION → UPDATE (RFC 1939) over a snapshot of INBOX |
| `src/handler.ts` | `createPop3Handler`: the wire `ProtocolHandler`; per-IP limit |
| `src/service.ts` | `createPop3Service: ServiceFactory`: loads `pop3.ini`, gets `storeServiceRef` and `saslServiceRef`, mounts `pop3` and `pop3s` |
| `src/config.ts` | `pop3ConfigShape` (`pop3.ini`) |

Commands: USER, PASS, AUTH (bare, `<mech>`, `<mech> <initial>`, `=`), CAPA, STLS, STAT, LIST [n], UIDL [n], RETR, TOP,
DELE, NOOP, RSET, QUIT. APOP and LAST parse and are refused with `-ERR`.
CAPA: `TOP`, `UIDL`, `RESP-CODES`, `AUTH-RESP-CODE`, `PIPELINING`, `IMPLEMENTATION`, and in AUTHORIZATION only `USER`,
`SASL <mechs>`, `STLS`.
Response codes used: `[AUTH]`, `[SYS/TEMP]`, `[SYS/PERM]`, `[IN-USE]`.

Tests (`packages/protocols/pop3/test`, node:test): parser; encoder (dot-stuffing and TOP, every 2- and 3-way chunk split); engine
(chunk-split invariance of the whole framer over a script with long lines, bare LF, AUTH mode; STLS buffer drop; timers);
socket sessions over `createWireDriver` with the in-memory store and an in-memory SASL fixture (PLAIN, LOGIN over a
user → password map, `test/support/sasl.ts`); two sessions on one maildrop; STLS with a certificate made by `openssl` at
test time, and implicit TLS; store failures through a wrapping `StoreService` seam; log IDs with `assertLogIds` plus
`cmd_id` checks on JSON log records. Ports 23900-23941. In the full gate (`node tools/coverage/run.ts`) `packages/protocols/pop3` is
100% lines, 98.8% branches, 100% functions.

## Decisions

| Decision | Why | Main alternative | To change |
| --- | --- | --- | --- |
| The engine answers one line at a time: after each command it parses nothing until the session submits the reply. | POP3 is strict request/response. Pipelined lines (RFC 2449 PIPELINING) wait in the buffer, so AUTH and STLS mode changes apply exactly to the following lines, and the driver's read high-water mark bounds the buffer. | Parse everything and let the session queue. | `Pop3Engine.#parse` / `#await`. |
| Lines over `max_line` (default 1 KB; RFC 2449 says 255) get `-ERR Line too long`, count as bad commands, and the rest of the line is discarded. AUTH lines have `max_auth_line` (16 KB). Bare LF ends a line. | Lenient for real clients, bounded for memory. | Close the connection. | `pop3.ini [limits]`. |
| STLS drops every byte buffered after the STLS line, and bytes that arrive before the handshake. USER is forgotten after TLS. | STARTTLS command injection (RFC 2595 §4 says the client discards pre-TLS state; the server does the same). | — | `engine.ts` `starttls`. |
| `login_requires_tls = true` (default): USER/PASS get `-ERR ... use STLS first`, and PLAIN and LOGIN are hidden from CAPA SASL and AUTH before TLS. This is IMAP's LOGINDISABLED. | 06 M16; RFC 2595 §2.2. | — | `[main] login_requires_tls = false`. The SaslService may still filter mechanisms on its own. |
| APOP is not supported (`-ERR APOP is not supported`), so the greeting has no timestamp. | APOP needs the clear-text password (or an MD5 of it) stored server-side; MD5 challenge/response is obsolete. | Implement it against a directory that keeps plaintext secrets. | Add an `APOP` case in `Pop3Session.#authorization`. |
| LAST is refused. | RFC 1725 removed it. | — | — |
| Bare `AUTH` lists the mechanisms as a multi-line `+OK`. | Not in RFC 5034, but Outlook and others send it. | `-ERR`. | `Pop3Session.#auth`. |
| The maildrop is a snapshot of INBOX at login: `select` for the UIDs and UIDVALIDITY, `fetchMeta(['size','blob'])`. Message numbers are snapshot indexes and never shift. Later deliveries are invisible until the next login. | RFC 1939 §5. | Live view. | `openMaildrop` in `session.ts`. |
| No exclusive lock by default; concurrent POP3 and IMAP sessions each work on their own view. `[main] exclusive = true` takes an in-process lock per account and answers a second login `-ERR [IN-USE]`. | RFC 1939 asks for an exclusive lock, but IMAP can always change the mailbox anyway, and UPDATE only touches this session's UIDs. The lock is per process (one service); it is not cluster-wide. | Lock by default. | `[main] exclusive`. |
| UIDL is `<uidvalidity>.<uid>`. | Unique and stable for as long as the mailbox keeps its UIDVALIDITY; printable ASCII, far below 70 characters (RFC 1939 §7). If UIDVALIDITY changes, every UIDL changes and clients download again, which is correct. | The EMAILID (RFC 8474), stable across COPY/MOVE too. | `Pop3Session.#transaction` UIDL. |
| DELE marks in memory. At QUIT in TRANSACTION, UPDATE adds `\Deleted` to exactly those UIDs, then `expunge(inbox, thoseUids)`. A connection that ends otherwise (drop, timeout) changes nothing. A message `\Deleted` by IMAP but not by this session is left alone. | RFC 1939 §6. | — | `Pop3Session.#quit`. |
| If UPDATE fails, QUIT answers `-ERR [SYS/TEMP] Some deleted messages were not removed`. If `\Deleted` was stored but the expunge failed, the messages keep `\Deleted`. | Two store calls, not one transaction: the store API has no "expunge these UIDs whatever their flags". | A store call that does both. | Needs a store API change. |
| RETR adds `\Seen` (before the bytes stream); TOP does not. | What most servers do; IMAP clients then show the message as read. | Leave flags alone. | `[main] retr_sets_seen = false`. |
| RETR/TOP first checks the message is still in the store; a UID expunged by another session since login gives `-ERR Message n was removed by another session`. | The blob can outlive the row (GC grace), so serving it would show a deleted message. | — | `Pop3Session.#retrieve`. |
| Message bytes go out as stored, through `dotStuff()`: leading `.` doubled, bare LF → CRLF, a final line end added, then `.CRLF`. LIST/STAT sizes are the stored sizes. | Stored mail from SMTP/LMTP/IMAP APPEND is CRLF, so the sizes match the wire; for a bare-LF message LIST is smaller than the bytes sent (RFC 1939 §11 allows the size to be an estimate). | Count the transformed size at login (reads every message). | `encoder.ts`. |
| TOP reads the stream only until its lines are through, then cancels the source. The header end is the first empty line (CRLF or LF). | Avoid reading whole large messages. | Use the message index header range. | `topLines`. |
| An identity with `account: null` is `-ERR [SYS/PERM] No mailbox for this user`. An account the store does not have, or an account without INBOX, is an empty maildrop. | A provisioned user whose account was never written to expects "0 messages". POP3 does not create accounts. | `[SYS/PERM]`, or `ensureAccount`. | `openMaildrop`. |
| Auth failure codes (RFC 3206): bad credentials, unknown user and malformed data → `[AUTH]`; `temporary` → `[SYS/TEMP]`; `disabled` → `[SYS/PERM]`. After `max_auth_failures` (3) the session closes. Every failure has already gone to the ban service inside SaslService. | — | — | `#authFailed`, `[limits] max_auth_failures`. |
| After `max_bad_commands` (10) bad commands (unknown, syntax, wrong state, too long) the session closes with `-ERR Too many bad commands`. "No such message" does not count. | — | — | `[limits] max_bad_commands`. |
| Timers are engine timers: `pre-auth` (60 s) until login, then `autologout` (10 min; values below 10 min are raised to it, RFC 1939 §3). They run only while waiting for client input. Expiry writes `-ERR Autologout; idle for too long` and closes without UPDATE. | RFC 1939 §3 says close without UPDATE. | — | `[timeouts]`; minimum in `MIN_AUTOLOGOUT_MS`. |
| `sessions_per_ip` (20, 0 = off) is counted in the handler, shared by `pop3` and `pop3s` of one service; the extra connection gets the greeting `-ERR [SYS/TEMP] Too many connections`. | — | Driver-level limit. | `[limits] sessions_per_ip`. |
| Unexpected errors in a command (store down, a bug) are logged at error and answered `-ERR [SYS/TEMP] Temporary failure, try again later`; the session continues. | The repo's error rule: a crash is a temporary failure. | Close the session. | `Pop3Session.#failed`. |
| STLS is offered only on the `pop3` mount (`starttls: true`) and when `[main] stls = true`. The server decides the driver's TLS mode per listener. | The handler cannot see the driver's TLS options. | — | `createPop3Service`. |
| Logging: every line goes through `conn.log`; each command rebinds with `cmd_id = <session id>.<n>`, and after login with `account`. Commands are logged at debug with PASS and SASL data redacted (`PASS ****`, `AUTH PLAIN ****`); AUTH continuation lines are never logged. | 00 §3.2.14. | — | `describe()` in `session.ts`. |
| SASL context: `protocol: 'pop3'`, `service: 'pop'` (the GSSAPI service name of RFC 5034), `host` from `[main] hostname`, else `os.hostname()`. | — | — | `[main] hostname`. |

## Gaps

- No hooks (`pop3_connect`, `pop3_auth`, ...). `ServiceContext.kernel` is unused; the IMAP hook set is the model when they are needed.
- `[LOGIN-DELAY]`, `EXPIRE` and `LOGIN-DELAY` CAPA are not implemented (no policy source).
- `exclusive` is per process, not cluster-wide.
- The timeout timer is cleared while a command runs, but a RETR stream to a slow client that takes longer than the
  driver's own `idleMs` can be cut by the driver's idle timer; the driver's write-stall timer handles stuck peers.
- No SASL `-PLUS` channel binding test (the fixture has PLAIN and LOGIN only); the `tls` passed to SaslContext is the live one.
- The `pop3.ini` shape is not in `test/shipped-config.test.ts` (a root file; see Requests).
- Not run: the whole `npm run ci` in one go. The gates were run one by one; the full coverage run passed its gate but
  had one failing test outside this package, `packages/storage/store-postgres/test/crash.test.ts` (kill -9, 10 iterations,
  `{"append":10,"move":12,"flag":5}`), not investigated.

## Requests (root files I did not edit)

1. `package-lock.json`: add the new workspace. Run `npm install --package-lock-only` at the root; the diff is the
   `node_modules/@haraka/pop3` link and the `packages/protocols/pop3` entry (dependencies above, devDependency `haraka`). Until
   then `npm ci` complains that the lock and `package.json` are out of sync, and `node_modules/@haraka/pop3` must be
   linked by hand (`ln -s ../../packages/protocols/pop3 node_modules/@haraka/pop3`) for `test/workspace-resolution.test.ts`.
2. `test/shipped-config.test.ts`: add `['pop3.ini', pop3ConfigShape]` (from `@haraka/pop3`). The same check runs in
   `packages/protocols/pop3/test/service.test.ts` meanwhile.
3. `packages/kernel/haraka`: compose `createPop3Service` and define `[listener:pop3]` (110, STARTTLS-capable) and
   `[listener:pop3s]` (995, implicit TLS). If `haraka` takes a runtime dependency on `@haraka/pop3`, keep the pop3 →
   `haraka` edge type-only (it is: `import type`).

## Re-run

```sh
npm ci   # after Request 1; or link node_modules/@haraka/pop3 by hand
node --test packages/protocols/pop3/test/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/protocols/pop3/src/**' packages/protocols/pop3/test/*.test.ts
node tools/coverage/run.ts        # the full gate; look at the packages/protocols/pop3 rows
npm run lint && npm run format:check && npm run typecheck && npm run licences
```

Tests need `openssl` on PATH (a self-signed certificate is made per test process) and ports 23900-23941.

## Sources

RFCs only; no other server source was read.

- RFC 1939 (POP3), RFC 1725 (LAST removed)
- RFC 2449 (CAPA, response codes, PIPELINING, line length)
- RFC 2595 (STLS)
- RFC 3206 (SYS and AUTH response codes)
- RFC 5034 (POP3 SASL AUTH)
- RFC 4422 (SASL), RFC 4648 (base64), RFC 8314 (implicit TLS, port 995)
