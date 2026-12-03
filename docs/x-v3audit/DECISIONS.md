# Decisions (x-v3audit)

## D1: Partial LMTP reply recovery at the `SmtpClientEngine` choke point (#3673)
- **Decision**: Emit partial `lmtp-replies` from `SmtpClientEngine` on `eof`, `idle` timeout, and protocol errors (`#fail`), and expose `pendingLmtpReplies` on `SmtpClientEngine` for caller-side timeouts (`SmtpClient.transaction`). Mark `SmtpClient.#closed = true` synchronously in `close()`.
- **Why**: One choke point fixes both `@haraka/outbound` (`SmtpTransport`) and `@haraka/deliver` (`createLmtpStoreTransport`). Marking `#closed` synchronously guarantees `ConnectionPool.give()` never parks a connection closed after incomplete LMTP replies.
- **Alternative**: Track LMTP replies separately in `SmtpTransport` and `lmtp-out`. Rejected to avoid duplicated protocol state.
- **How to change**: Adjust `SmtpClientEngineImpl.#flushPartialLmtp` and `SmtpClient.transaction` in `packages/protocols/smtp/src/client-engine.ts` and `packages/services/outbound/src/client.ts`.

## D2: Sticky-false `RemoteInfo.everyHopLocal` for `STATUS` (#3652)
- **Decision**: Add optional `RemoteInfo.everyHopLocal` in `@haraka/core`, backed by `RemoteState.every_hop_local` in `packages/kernel/haraka/src/smtp/state.ts`, initialized from `isLocalIp(proxy.proxyIp) && isLocalIp(remote.ip)` when PROXY is used and updated via `&&= client.is_local` on every `XCLIENT`. Gate `status` on `everyHopLocal`.
- **Why**: `Session.proxy` only reflected HAProxy PROXY, leaving `XCLIENT` from a remote relay claiming `127.0.0.1` able to pass `remote.isLocal && proxy === null`. Tracking sticky-false locality across all hops matches v3's fix and covers both directions (remote relay claiming local, local relay forwarding remote then local).
- **Alternative**: Populate `Session.proxy` on XCLIENT. Rejected because `Session.proxy` is typed for PROXY protocol v1/v2 (`version: 1 | 2`, `tlvs`).
- **How to change**: Edit `RemoteState` in `packages/kernel/haraka/src/smtp/state.ts` and `session.ts:#xclient`.

## D3: `
` end-of-headers without weakening SMTP smuggling rules (#3649)
- **Decision**: Keep `SmtpServerEngine` DATA smuggling rules unchanged (`bare_lf=reject` by default; `DATA` terminator strictly `CRLF.CRLF`). Accept `+
` blank lines as end-of-headers in `MessageBody`, `Headers.parse`, `SieveMessage` (`headerEnd`), and legacy `Transaction`, rendering canonical `
` on output.
- **Why**: Prevents header/body misparsing for stored or forwarded messages containing `
` (sSMTP / PHP 8 `mail()`) without permitting bare-CR/LF SMTP smuggling on the wire.
- **Alternative**: Relax `SmtpServerEngine` `bare_lf=reject` for `
`. Rejected because RFC 5321 §2.3.8 forbids bare CR in SMTP DATA and relaxing wire framing risks smuggling.
- **How to change**: Adjust `MessageBody.#findSeparator`, `headerEnd`, and `Transaction.add_data`.

## D4: Cross-domain LMTP aliases in `queue/lmtp` (`haraka-plugin-aliases#25`)
- **Decision**: In `plugins/plugin-bundled/src/lmtp.ts`, accept `queue.wants === 'outbound'` when every accepted recipient's domain has an explicit section in `lmtp.ini`. Leave `queue.wants === 'outbound'` to outbound when any target domain is not listed in `lmtp.ini`. Also normalize legacy `address()`-method objects in `SmtpTransaction.rcpts`/`mailFrom`.
- **Why**: Matches the exact failure mode reported in `haraka-plugin-aliases#25` (cross-domain alias between two LMTP-hosted domains) without hijacking aliases that forward to external domains.
- **Alternative**: Add a new `lmtp.ini` boolean option. Rejected because matching explicit domain sections in `lmtp.ini` requires zero extra configuration and preserves external outbound forwarding.
- **How to change**: Edit `lmtpPlugin` in `plugins/plugin-bundled/src/lmtp.ts`.

## D5: Privilege dropping / `setgroups` (#3656)
- **Decision**: Marked `n/a` for Haraka v4. No `user`/`group` config keys or `setuid`/`setgid` calls exist in v4 (modern deployments run unprivileged under systemd/containers with `CAP_NET_BIND_SERVICE` or reverse proxies).
- **Why**: Adding privilege dropping is a new feature outside an audit fix. If `user`/`group` privilege drop is added later, it must call `process.setgroups?.([])` before `process.setuid` when `process.getuid?.() === 0`.
- **Alternative**: Implement full `user`/`group` dropping in `packages/kernel/haraka/src/cli.ts`. Rejected as out of scope.
- **How to change**: Add `user`/`group` to `smtpShape` and call `setgroups([])` before `setgid`/`setuid` after binding listeners.

## D6: Pipelined command & unread reply bounds (GHSA-5qcg-jg6h-833g / #3658)
- **Decision**: Enforce `MAX_PENDING_COMMAND_BYTES` (1 MiB default, configurable via `SmtpServerOptions.maxPendingCommandBytes`) in `SmtpServerEngine` for buffered non-DATA command bytes (including pre-banner), and pause `SocketConnection.#pump` event delivery whenever `write` backpressure is active until `drain`.
- **Why**: Bounds both halves of GHSA-5qcg-jg6h-833g at the shared protocol and wire choke points so all protocols (SMTP, IMAP, POP3, ManageSieve) inherit unread-reply backpressure automatically.
- **Alternative**: Per-protocol write-queue checks in each session handler. Rejected as duplicated and error-prone.
- **How to change**: Adjust `MAX_PENDING_COMMAND_BYTES` in `packages/protocols/smtp/src/server-engine.ts` or write-pause checks in `packages/protocols/wire/src/socket-driver.ts`.
- **Superseded (fix-mail)**: the engine cap closed sessions with a pipelined `BDAT LAST` chunk over 1 MiB. It is removed; the driver's read pause at `readHighWaterMark` bounds pipelined command bytes (`packages/protocols/smtp/test/wire.test.ts`).
