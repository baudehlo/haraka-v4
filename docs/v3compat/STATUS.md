# Status (v3compat)

v3-compatibility gaps found by a real port (Email It In, `email-to-storage-haraka-v4/haraka/PORT-V4.md`), each with a
failing test first.

| Item | PORT-V4 | Fix | Decision |
|---|---|---|---|
| Relayed mail never sent without `config/services` | gap 6 | a daemon without the file runs `smtp` + `outbound` | N26 |
| `message_stream.pipe` hangs on old-style streams | gap 11 | only `write() === false` waits for `'drain'` | |
| `plugins/<name>/package.json`; npm plugins above the root | gaps 1, 2 | core loader and legacy `Plugin` use v3's order with Node's resolution; the plugin is named in the error | |
| `process_title` 421 in workers | gap 4 | the worker gets a `send` that drops the message | N23 |
| v3 `listen` on 587/465 accepted mail without AUTH | gap 13 | `auth = required`, `sender_check = false` (v3 refused MAIL there too) | N24 |
| DSNs lose the reason | gap 14 (reason part) | every non-2xx reply goes into the text and `Diagnostic-Code` | N25 |

v3compat2: on `auth = required` listeners a session a plugin made relaying (relay ACL) sends without AUTH, as v3
did on 587/465 (N24). Open: DKIM signing of bounces and `outbound.bounce_message` (rest of gap 14) are not done.
