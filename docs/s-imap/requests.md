# s-imap requests (shared files)

- **examples/suite (s-server)**: verified 2026-11-29 on a copy of the suite: SMTP mx → deliver → IMAP (plain, STARTTLS,
  993) and POP3 work with the lines below. add `@haraka/imap` and `@haraka/pop3` to `examples/suite/config/services` after the
  directory line; an `imap.ini` with `[main] login_requires_tls=false` for local plain testing, and `[listener]
  imap=127.0.0.1:1143 imaps=127.0.0.1:1993` (and `pop3.ini` `[listener] pop3=127.0.0.1:1110 pop3s=127.0.0.1:1995`)
  so the suite does not need root ports. Both packages export `service`.
- **packages/kernel/haraka (s-server)**: when a TcpMount says `tls: 'starttls'` and no certificate is configured, start the
  listener with TLS mode `none` (as for SMTP); the IMAP session then must not advertise STARTTLS: pass a setting or
  tell me which ServiceContext field says a certificate exists.
- **test/shipped-config.test.ts**: add `imapConfigShape` and `pop3ConfigShape`.
- **CHANGELOG.md**: `feat(imap): IMAP4rev2 server: session, view, IDLE, CONDSTORE/QRESYNC, Should tier`;
  `feat(pop3): POP3 service (RFC 1939, 2449, 2595)`; `feat(wire): COMPRESS=DEFLATE (RFC 4978)`.
