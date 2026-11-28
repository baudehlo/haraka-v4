# WP0 interface changes

Each row: date, package, change, why, who is affected.

| Date | Package | Change | Why | Affected |
| ---- | ------- | ------ | --- | -------- |
| 2026-11-28 | smtp | `SmtpServerInput` `reply`: field `then` renamed `after` (type `ReplyThen` unchanged); when omitted, the reply code picks the mode (354 data, 334 auth-continue, 221/421 close) | An object literal with a `then` key fails Biome's `noThenProperty` (a thenable hazard), so every session would need a suppression | t1-smtp only (no other package builds the input yet) |
| 2026-11-28 | wire | `ProtocolHandler.onOpen?(conn)` added (optional) | The handler had no hook between accept and the first byte, so a session could not send its greeting (SMTP 220, IMAP `* OK`) | t2-imap (optional, additive) |
| 2026-11-28 | smtp | `SmtpClientEvent` gains `tls-established` (with `TlsInfo`) | The client session must see the negotiated TLS to apply the per-message TLS policy (verify, MTA-STS) and to know EHLO is needed again; the event set had none | t1-smtp only (outbound/queue later) |
