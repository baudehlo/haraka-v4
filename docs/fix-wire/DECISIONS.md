# fix-wire decisions

## D1. The hang was the test helper's regex; the driver leak fixed alongside

- **Decision.** `Client.until` (packages/wire/test/support.ts) no longer accepts a `RegExp`; it takes a string or a predicate. The two large-reply waits use `endsWith`.
- **Why.** `/y{3000000}\r\nAFTER\r\n/` backtracks quadratically over a partial read: at every start position it matches the remaining `y`s and fails. 10 000 bytes cost 214 ms on this Mac, so a 2.9 MB partial read costs hours. Standalone, the reply arrives whole before the 5 ms poll, so the test passes. Under load the poll sees a partial reply and spins at 100% CPU inside one synchronous `RegExp.test`, where `--test-timeout` cannot fire. `/x{200000}\r\n/` in the write high-water-mark test had the same shape (about 85 s worst case).
- **Driver.** The driver has no synchronous loop. It did have a related production bug: a write-stream blocked on `drain` waited forever if the socket was destroyed. The source was never cancelled, and its promise and buffers leaked per connection. It now waits for `drain` or `close`, and stops on `socket.destroyed`. Leaving the `for await` loop cancels the source.
- **Alternative.** Keep RegExp support and document the trap. Rejected: the type is the guard.
- **Change it.** `until`'s signature in support.ts.

## D2. Crash test asserts durability, not throughput

- **Decision.** packages/store-postgres/test/crash.test.ts asserts no failures (loss, duplication, UID/MODSEQ reuse, verify) and `counts.append > 0`. It no longer asserts `append > iterations`.
- **Why.** Each kill lands 20–200 ms after start. Under load the host may not finish one append before the kill, so a per-cycle count measures machine load. One append overall proves the ops ran.
- **Alternative.** At least one append per cycle (`append >= iterations`). Rejected: that failed at 9 of 10 under load.
- **Change it.** The assertion line in the test. packages/store-sqlite/test/crash.test.ts has the same `> ITERATIONS` assertion and I do not own it (see STATUS.md).

## D3. `ConnectTarget.servername` / `localAddress`

- **Decision.** `servername` sets SNI (host names only, RFC 6066 §3) and the certificate name check (`tls.connect` `host`). `localAddress` binds the source IP. Without `servername`, the check uses `host`.
- **Why.** Requested by s-outbound: dial the MX address, verify the MX name, bind a per-sender IP. Before, a client dialling an IP was checked against `localhost` (Node's fallback when neither `host` nor `servername` is set).
- **Change it.** `ConnectTarget` in packages/wire/src/driver.ts and `upgrade()` in socket-driver.ts.
