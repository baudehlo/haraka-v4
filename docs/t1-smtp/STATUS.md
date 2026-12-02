# t1-smtp STATUS

Branch `t1-smtp`. Packages `@haraka/smtp`, `@haraka/wire`; `conformance/smtp/`, `bench/smtp/`.

## Done

- **Server engine** (`packages/protocols/smtp/src/server-engine.ts`): sans-IO SMTP/LMTP, one command handed to the session at a
  time, pipelined commands held in the buffer. PIPELINING (RFC 2920 group check, early-talker flag, 554 for a
  pipelined DATA with no accepted RCPT), SIZE, 8BITMIME/BINARYMIME, SMTPUTF8 (553 5.6.7 without the parameter),
  ENHANCEDSTATUSCODES (written only when offered, never on the greeting or HELO/EHLO reply), STARTTLS framing,
  AUTH framing (334 → `auth-response` events, 12288-octet lines, initial response redacted from `raw`), DSN
  parameter parsing, CHUNKING/BDAT, LMTP per-recipient replies (also after BDAT LAST), RFC 9422 LIMITS, maxErrors.
  The engine learns what was offered from the EHLO reply the session sends, and refuses parameters of extensions not
  offered (555, RFC 5321 §4.1.1.11).
- **DATA path**: per-chunk scan with `Buffer.indexOf` for LF and CR, line-start dot unstuffing, body handed on as
  subarrays of the input (one copy only when 1–3 lookahead bytes straddle a read), v3's long-line wrap, size limit
  (`message-too-large`, data stops, `last` still sent). Header parsing is left to `message-index`/the kernel (the
  engine hands raw bytes).
- **Smuggling defences** (invariants, tested): bare LF/CR in commands → 500; in DATA `reject` → 451 + close and
  `<LF>.<CRLF>` never ends DATA, `normalise` → CRLF but the end marker must be a real `CRLF.CRLF` (Postfix
  `normalize`); every line pipelined after end-of-DATA before its reply is refused with one 503 each, a flood over
  8192 bytes closes (GHSA-rp4q-8m6x-c43c); plaintext pipelined after STARTTLS is discarded, also for a legacy
  plugin-handled STARTTLS (`after: 'starttls'` on any reply); TLS ClientHello on a plaintext port → 501 + close.
- **Reply table** (`legacy-replies.ts`): v3.4.2's `*_respond` matrix as data incl. the oddities (DENYSOFT 421/450/451,
  `next(DISCONNECT)` after mail accepts, noop DENYSOFT 250, LOOP, pop-recipient, HOOK_NEXT), DSN override,
  `{sender}`/`{rcpt}` texts; native `phaseDefaults` with 451/421 4.3.0 crash replies.
- **Client engine** (`client-engine.ts`, `client-policy.ts`): greeting/EHLO/capabilities, pipelined groups (only while
  every unanswered command is MAIL/RCPT/RSET), one at a time without PIPELINING, reply ↔ command matching, enhanced
  codes read when offered, DATA dot-stuffing (bare CR/LF → CRLF, so a relay never forwards a smuggled terminator),
  BDAT framing, LMTP replies, SASL steps, STARTTLS (plaintext after the 220 dropped; capabilities void), reuse via
  RSET. `planTls` gives the per-message TLS step and TLS-RPT result; `mailParams`/`rcptParams` use SIZE, 8BITMIME,
  SMTPUTF8, DSN, REQUIRETLS only where offered.
- **XCLIENT**: `parseXclient` (Postfix attributes, xtext, `[UNAVAILABLE]`, control characters stripped); the verb
  reaches the session as `UNKNOWN` (WP0); an accepted XCLIENT ends the transaction in the engine.
- **Wire driver** (`packages/protocols/wire/src/socket-driver.ts`): listen/connect, implicit TLS and STARTTLS (server and client;
  STARTTLS waits until the reply's write callback), SNI via the CertStore (cached contexts, dropped on `watch`),
  PROXY v1/v2 from trusted CIDRs only (header timeout, bytes after the header put back), read backpressure (engine
  `buffered` and pause/resume actions), write high-water mark and stall close, cork/uncork per turn with TCP_NODELAY,
  `write-stream`, engine timers, idle timeout, AbortSignal on disconnect (`ABORT_DISCONNECT`/`ABORT_DRAIN`/
  `ABORT_SHUTDOWN`), drain with deadline, SO_REUSEPORT on Linux, every line through `conn.log` (bound `conn_id`,
  `rebind` for transactions) or the listener's scoped logger. `parseProxy` is pure.
- **Conformance**: v3 ports (`packages/protocols/smtp/test/v3-ported.test.ts`, named after each v3 test); chunk-split
  invariance and fuzzer (`packages/protocols/smtp/test/property.test.ts`); mini v4 server (`conformance/smtp/server.ts`); v3.4.2
  differential (`conformance/smtp/diff.ts`, corpus of 49 scripts, `expected-differences.json`).

## Numbers (2026-11-28, M4 Pro shared with three other agents, Node 24.22.1)

- Coverage: `packages/protocols/smtp/src/**` 100/100/100; `packages/protocols/wire/src/proxy.ts` 100/100/100; `packages/protocols/wire` 100 lines,
  99.1 branches, 96.4 functions.
- Fuzz: 100,000 runs clean (`SMTP_FUZZ_RUNS=100000`); chunk-split 20,000 runs per property clean; CI runs 2,000/400.
- v3 differential: 49 scripts, 13 differences, all `intended` with an RFC or WP0 citation, 0 `bug`, 0 `v3-bug`,
  0 unexplained. The list is `conformance/smtp/expected-differences.json`.
- Engine CPU (`node bench/smtp/budget.ts`), against 05 §8.3:

| case | CPU | budget |
| ---- | --- | ------ |
| NOOP (push + reply) | 0.8 µs | – |
| MAIL with params + RSET | 2.6 µs | – |
| 2 KB message on a reused session (envelope pipelined, body, RSET) | 6.7 µs | ≤ 100 µs |
| 1 MB DATA in 64 KiB reads | 0.57 ms | ≤ 1 ms |
| 1 MB DATA in 1 KiB reads | 0.72 ms | ≤ 1 ms |

  Engine only: no kernel, plugins, sockets or header parsing.

## Interface changes (all in docs/wp0/changes.md)

- smtp: `SmtpServerInput` `reply.then` → `reply.after` (Biome `noThenProperty`); default mode from the code.
- wire: `ProtocolHandler.onOpen?(conn)` (no place to send a greeting before).
- smtp: `SmtpClientEvent` `tls-established`.

## Decisions taken here (for Matt to confirm)

1. **Commands after end-of-DATA**: v3's rule kept: every line that arrives before the final reply is refused 503,
   including RFC 2920-legal RSET/MAIL/QUIT. The task text said "unless pipelining allows them"; I read that as BDAT:
   after `BDAT n LAST` pipelined commands run normally, because the chunk size frames the data and there is no end
   marker to disagree on. Changing DATA to allow RFC 2920 groups is a one-line switch in `#endData`.
2. **Bare LF in commands** is refused (500 5.5.2) per WP0 `server.ts`; v3 accepted it. Netcat users will notice.
3. **Nested MAIL** → 503 (RFC 5321); v3 reset the transaction silently.
4. **Unknown MAIL/RCPT parameters** → 555; v3 ignored them. Plugins that add parameters must register an extension.

## Gaps

- `COMPRESS` is not implemented in the driver (it closes the connection with a warning); IMAP needs it (08 §11.6).
- DANE: `planTls` fails `dane` policies with `dane-required`; TLSA matching belongs to a DANE resolver.
- The driver logs only outgoing protocol lines (`S:`); incoming commands are the session's to log from the engine
  events, where AUTH is already redacted.
- `connect()` uses fixed timeouts/backpressure (WP0's signature has no options parameter).
- `readHighWaterMark` must exceed the longest line the engine may hold (12288 for AUTH), or a partial line stalls.
- The differential has no TLS case (the v3 instance runs without the tls plugin); STARTTLS injection is covered by
  engine and wire tests.
- XCLIENT is not applied to the session (the kernel's job): the engine only clears the transaction.

## Re-run

```sh
npm ci && npm ci --prefix bench/v3 --no-audit --no-fund
npm run ci
node --test packages/protocols/smtp/test/*.test.ts packages/protocols/wire/test/*.test.ts test/conformance/smtp.test.ts
SMTP_FUZZ_RUNS=100000 SMTP_SPLIT_RUNS=20000 node --test packages/protocols/smtp/test/property.test.ts
node conformance/smtp/diff.ts            # starts v3.4.2 (bench/v3) on 32601 and a mini v4 server
node conformance/smtp/diff.ts --v3 2525 --v4 2526 --scripts bdat,transaction
node bench/smtp/budget.ts [--scale 2]
rm -rf conformance/work/smtp-v3
```

## Sources (clean-room)

RFC 5321, 1870, 2034, 2920, 3030, 3207, 3461, 3463, 4954, 6152, 6531, 6710, 8689, 8460, 9266, 9422, 2033, 2852;
HAProxy proxy-protocol.txt; Postfix XCLIENT_README and smtp-smuggling.html (documentation); Haraka v3.4.2
(`connection.js`, `plugins/tls.js`, `plugins/xclient.js`, `test/`, haraka-utils `rfc1869.js`; MIT); the research set.
No AGPL/GPL/LGPL source was opened.
