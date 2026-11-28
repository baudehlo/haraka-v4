# WP0 interface changes

| Date | Package | Change | Why | Affected |
| --- | --- | --- | --- | --- |
| 2026-11-28 | message-index | `MimeParseProblem` gains `'header-limit'` | a header block over `MimeLimits.maxHeaderBytes` is cut; no existing value said so | anyone switching exhaustively on `MimeParseProblem` (none today) |
| 2026-11-28 | imap | `Framer.buffered` (readonly number) | the engine must report unparsed bytes as `Engine.buffered`; only the framer knows them | the IMAP engine (WP6/WP9) |
| 2026-11-28 | imap | `ParseError.code?: ResponseCode` | UIDONLY needs `BAD [UIDREQUIRED]` (RFC 9586); a reason string cannot carry a code | the session's BAD reply |
| 2026-11-28 | imap | `FetchModifiers.partial?: [number, number]` | RFC 9394 PARTIAL is also a FETCH modifier (Should tier) | FETCH handler |
| 2026-11-28 | imap | `StatusItem` gains `'DELETED-STORAGE'` | RFC 9208: required with QUOTA=RES-STORAGE | STATUS handler |
| 2026-11-28 | imap | `Command` gains `CANCELUPDATE` (`tags`) and `GETJMAPACCESS` | RFC 5267 CONTEXT=SEARCH and RFC 9698 JMAPACCESS are Should tier and had no command | session handlers |
| 2026-11-28 | imap | `Response` STATUS items may be `string`; `Response` gains `JMAPACCESS` (`url`) | MAILBOXID (RFC 8474) is a string-valued STATUS item; RFC 9698 has a response | STATUS / JMAPACCESS handlers |
| 2026-11-28 | imap | `ResponseCode` BADURL gains `url`; new `MESSAGELIMIT` (`limit`, `uid`) | RFC 4469 §5 BADURL carries the URL; RFC 9738 MESSAGELIMIT (Later tier) carries numbers | CATENATE/URLAUTH and MESSAGELIMIT handlers |
| 2026-11-28 | imap | Framer contract: it stops after every `command-end`, `error`, `auth-line` and `idle-done`; `push(new Uint8Array(0))` resumes; after `acceptLiteral`/`rejectLiteral` the same | the session must switch mode (IDLE, AUTHENTICATE) or replace the framer (STARTTLS) before the next bytes are read; doc comment only, no type change | the IMAP engine |
