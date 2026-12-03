# fix-web STATUS

Fixes for the web and protocol findings in the review of 4d7ee76d..main (rev-services 1–5). Each fix has a test that
failed before it.

## Done

- **JMAP push slots** (jmap/src/server.ts). EventSource: the abort listener is added right after the slot is taken,
  and every resource (slot, subscription, ping timer, alerts, held credentials, channel) goes into one list that
  `stop()` releases once; a resource acquired after the client left is released at once. WebSocket: the close handler
  is registered before `await openAccount`; a failed `openAccount` closes the socket with 1011 (it used to reject and
  leak the slot); a WebSocketPushEnable still running at close is unsubscribed when it finishes. Both per-user caps
  (16) keep their tests; the WebSocket cap got one.
- **Webmail CSS** (webmail/src/sanitise.ts). Matching runs on the unescaped CSS; the output keeps the original text and
  replaces only the matched spans (mapped back through an offset table). `.md\:flex`, `.w-1\/2`, `#\31 23` and
  `"\3c/style\3e"` survive; every escape-bypass test still passes. `@import`, `url()` and `image-set()` now match
  in one pass.
- **Doctor MTA-STS** (onboard/src/doctor.ts). Reads through `readLimitedText`. A policy over 64 KiB reports "serves a
  policy larger than 64 KiB" (`wrong`); `PolicyFetcher` bodies may be `null` for that. `policyFetcher({ allow })`
  builds the default fetcher (the test reaches loopback through it).
- **MCP replay set** (mcp/src/server.ts). When 10,000 live redeemed states are held, a new confirmation gets
  `RateLimitError` (HTTP 429, Retry-After until the oldest expires) and is not redeemed, so it can be retried.
  `RateLimitError` takes an optional message.
- **PushSubscription cap** (jmap/src/push/subscription.ts). The count is live, unexpired subscriptions not being
  destroyed; expired or repeated ids in `destroy` free nothing.

## Notes for others

- The MCP replay set is per process, not per caller: one caller who redeems 10,000 states in 10 minutes blocks
  confirmations for everyone until they expire (the per-caller rate limit bounds how fast).
- WebSocket messages sent before `openAccount` finishes are still dropped (no listener yet); unchanged.
- haraka `http.ts` calls `mount.upgrade(...)` without a `.catch`; JMAP's upgrade no longer rejects on a store
  failure, but a throwing `authenticate` would still be an unhandled rejection there.
