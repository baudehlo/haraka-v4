# x-crlf decisions

Security work for a private advisory against Haraka v3 3.4.2 `auth_vpopmaild` (CR/LF in SMTP AUTH credentials injects
vpopmaild commands). In triage: nothing about it leaves this repo.

## D1. One shared guard in `@haraka/core`

- **Decision:** `packages/kernel/core/src/line-safe.ts` exports `hasControl`, `assertLineSafe(value, what)` and
  `assertHeaderField(name, value)`; the last two throw `HarakaError('UNSAFE_VALUE')`. Every line-protocol writer and
  every header writer calls these; no call site has its own regex.
- **Why:** every package already depends on core; a single predicate keeps the rule (C0, DEL, C1) identical
  everywhere.
- **Alternative:** a helper per package (auth, plugin-bundled, outbound). Rejected: the rules drift.
- **Change it:** edit `line-safe.ts`; its test pins the character set.

## D2. The control set is C0, DEL and C1

- **Decision:** U+0000–U+001F and U+007F–U+009F, TAB included.
- **Why:** RFC 4013 §2.3 (SASLprep) prohibits C.2.1 (ASCII controls) and C.2.2 (C1 among others). TAB is a field
  separator in some protocols (Postfix policy is `\n`-delimited, LDAP/milter macro values NUL-delimited).
- **Alternative:** only CR, LF, NUL. Rejected: other controls (ESC, TAB) still corrupt logs and some protocols.
- **Change it:** the `CONTROL` regex in `line-safe.ts`.

## D3. vpopmaild: refuse before connecting; spaces refused in both fields

- **Decision:** `vpopmaildLogin` returns false without opening a connection when the login or the password holds a
  control character or a space; `vpopmaildDirectory.lookup` returns null for such a login.
- **Why:** vpopmaild reads one command per line, so a line break starts a second command in the session. Its source is
  GPL, so per the clean-room rule it was not read, and no vpopmaild container was run. We treat the protocol as
  space-delimited (as `slogin user password` suggests): a space in the login shifts the arguments
  (`alice@x pw` became `slogin alice@x pw <password>`, which the stand-in server authenticated with the wrong
  password); a space in the password would at best be truncated. A failed login is the safe answer for both.
- **Alternative:** send passwords with spaces and let vpopmaild decide (v3 behaviour). Choose it only after a
  black-box run against a real vpopmaild shows it keeps the rest of the line as the password.
- **Change it:** `unsafe` in `plugins/plugin-bundled/src/vpopmaild.ts`.

## D4. SASL: malformed, checked in the Authenticator, counted against the IP only

- **Decision:** `Authenticator.refuseControls` fails a login, password or authzid with a control character as
  `malformed` in `password()` (PLAIN, LOGIN, IMAP LOGIN, POP3 USER/PASS, ManageSieve, web login), `cramMd5()`,
  `token()` (XOAUTH2 user, OAUTHBEARER authzid), `certificate()` (EXTERNAL authzid) and the SCRAM mechanism
  (username and authzid, `e=invalid-username-encoding`). It is checked before the throttle and the directory. The
  failure is recorded with an empty username.
- **Why:** the Authenticator is the one place every protocol passes through, so a directory backend (vpopmaild,
  LDAP, a remote proxy) never sees such bytes. An empty username keeps attacker bytes out of ban keys and the
  `lockAccount` log line; the IP counter still counts the attempt (tested: `ip_threshold` probes ban the IP).
- **Alternative:** check in each mechanism. Rejected: IMAP LOGIN, POP3 and the web login bypass the mechanisms.
- **Change it:** `refuseControls` in `packages/services/auth/src/sasl/authenticator.ts`.

## D5. Remove the vendored v3 `auth/auth_vpopmaild.js`

- **Decision:** delete `packages/kernel/legacy/plugins/auth/auth_vpopmaild.js`.
- **Why:** the native port shadows the name, but the plugin loader searches the v3 copies last, by path:
  `auth/./auth_vpopmaild`, `./auth/auth_vpopmaild`, `auth//auth_vpopmaild` and (on a case-insensitive file system)
  `Auth/auth_vpopmaild` all loaded the v3 file. It was never asked for AUTH (the session handles AUTH itself and answers
  504 without a SASL service), but it advertised `AUTH PLAIN LOGIN` and kept the unvalidated `slogin` code reachable.
  A file that is not shipped cannot load. Such a name now fails boot with `PLUGIN_NOT_FOUND`.
- **Alternative:** canonicalise plugin names in `resolvePlugin` (normalise the path, match case). More code, and every
  other vendored v3 copy with a native port keeps the same spelling problem, which is harmless for them.
- **Change it:** restore the file from git history (v3.4.2 commit c142f7d5).

## D6. Refuse at the writer, sanitise only where refusing would break mail flow

- **Decision:** line protocols and generated headers refuse (throw `UNSAFE_VALUE` / `GW_INVALID_DATA`, or fail the
  login). Values read from received mail are made safe instead: `decodeWords` turns a decoded CR/LF/NUL into a space,
  Sieve's `addressesOf` drops addresses with controls, milter `cstrings` turns NUL into a space, the v3
  `add_header` shim folds every line break.
- **Why:** a refusal driven by a received message would let any sender make delivery fail (a Sieve vacation that
  throws fails the delivery); a refusal driven by a client or a plugin is that client's error.
- **Alternative:** refuse everywhere (fail closed). Rejected for the received-mail paths above.
- **Change it:** per site, see AUDIT.md.

## D7. JMAP EmailSubmission envelope validation

- **Decision:** `mailFrom.email` must be an address without whitespace, controls or `<>` (or empty: the null
  reverse-path); `rcptTo` emails exclude controls too (`invalidRecipients`); parameter names must be RFC 5321
  esmtp-keywords and values esmtp-values. Bad ones are `invalidProperties` on `envelope`.
- **Why:** an owner of a `*@domain` address passed `maySendAs` with `x\r\nRSET\r\nMAIL FROM:<ceo@…>\r\nz@domain`,
  and it was queued. The SMTP client guard (D8) would stop it at delivery, but a submission should fail when made.
- **Change it:** `EMAIL_RE`, `PARAM_KEY`, `PARAM_VALUE` in `packages/protocols/jmap/src/mail/submission.ts`.

## D8. SMTP client commands are checked before the engine changes state

- **Decision:** `formatCommand` throws `UNSAFE_VALUE` for a control character in the command line; `submit` formats
  every command of a `send` first, and checks an AUTH response, so a refusal leaves the engine as it was.
- **Why:** one choke point for outbound, smtp_forward, smtp_proxy, LMTP and auth_proxy, whatever the source of the
  address (queue files, v3 plugins, Sieve, JMAP).
- **Change it:** `packages/protocols/smtp/src/client-engine.ts`.

## D9. HeaderEditor refuses; folding is the only line break

- **Decision:** `Headers.add/prepend/insert` call `assertHeaderField`. A plugin that adds a bad value crashes, and the
  error policy turns that into DENYSOFT.
- **Why:** `render()` turned a bare LF into CRLF, so `yes\nBcc: x` became a second field. Refusing makes the plugin
  bug visible; silently folding would hide it. The v3 shim keeps v3's lenient folding (D6).
- **Change it:** `packages/kernel/haraka/src/smtp/headers.ts`.

## D10. Text log lines: every line break starts a new line with the id

- **Decision:** the text sink splits a message and an error message on CR, LF and CRLF, and writes each piece with the
  `[LEVEL] [id] [origin]` head; logfmt escapes `\r` as it escaped `\n`.
- **Why:** 00 §3.2.14.5 already repeats the id on each line; a bare CR or an error message with LF slipped past it,
  so attacker text could forge a line for another connection.
- **Alternative:** escape line breaks in the text sink. Rejected: multi-line messages and stacks are meant to read as
  lines.
- **Change it:** `lines()` in `packages/kernel/core/src/runtime/logger.ts`.
