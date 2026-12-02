# x-crlf status

Security task: the private advisory against Haraka v3 3.4.2 `auth_vpopmaild` (CR/LF in SMTP AUTH credentials injects
vpopmaild commands), its v4 counterpart, and an audit of the whole class. In triage: keep it in this repo.

## Done

1. vpopmaild: a stand-in vpopmaild test showed the injection (`pw\r\nadd_user …` reached the server and AUTH
   succeeded; a space in the login authenticated with the wrong password). Fixed: a control character or a space in
   the login or password fails before connecting (DECISIONS D3).
2. SASL: `Authenticator.refuseControls`, `malformed` for every mechanism, IMAP LOGIN, POP3, ManageSieve and the web
   login, counted against the IP (tested over SMTP, IMAP, POP3, ManageSieve, and the ban after `ip_threshold`).
3. Audit: 39 sites in AUDIT.md. Fixed with tests: JMAP EmailSubmission envelope (command injection by a catch-all
   owner), SMTP client commands, HeaderEditor, milter NULs, RFC 2047 decoding, Sieve vacation/notify, iCalendar/vCard
   content lines, iMIP addresses, JMAP header text with controls, the v3 `add_header` shim, text/logfmt log lines.
4. The vendored v3 `auth_vpopmaild.js` loaded under misspelt names; removed (D5).

## Gaps

- Spaces in vpopmaild passwords: behaviour of a real vpopmaild not verified (GPL source; no container run).
- See AUDIT.md "Not covered".

## Re-run

```sh
node --test plugins/plugin-bundled/test/vpopmaild.test.ts packages/services/auth/test/control-chars.test.ts \
  packages/services/auth/test/sasl.test.ts packages/kernel/core/test/line-safe.test.ts packages/protocols/smtp/test/client.test.ts \
  packages/protocols/jmap/test/submission-envelope.test.ts
npm run ci
```
