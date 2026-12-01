# x-crlf decisions

Security work for a private advisory against Haraka v3 3.4.2 `auth_vpopmaild` (CR/LF in SMTP AUTH credentials injects
vpopmaild commands). In triage: nothing about it leaves this repo.

## D1. One shared guard in `@haraka/core`

- **Decision:** `packages/core/src/line-safe.ts` exports `hasControl`, `assertLineSafe(value, what)` and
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
- **Change it:** `unsafe` in `packages/plugin-bundled/src/vpopmaild.ts`.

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
- **Change it:** `refuseControls` in `packages/auth/src/sasl/authenticator.ts`.
