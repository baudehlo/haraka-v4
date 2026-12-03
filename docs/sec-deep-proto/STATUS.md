# sec-deep-proto status

## Done

Deep adversarial security audit across all 9 owned protocol, delivery, and plugin boundaries (`imap`, `pop3`, `managesieve`, `sieve`, `jmap`, `dav`, `mcp`, `deliver`, `plugins/*`). Found and systemically fixed 10 vulnerability classes (DP1–DP10) with TDD exploit/regression tests:

- **DP1 (Critical):** Prototype pollution fixed at shared JSON patch choke points in JMAP `applyPatch` and MTA Hooks `parsePointer`/`locate`.
- **DP2 (High):** IMAP `SETMETADATA`/`GETMETADATA`/`LIST RETURN (METADATA)`/`NOTIFY` hardened via `isInternalMetadata` so `/private/vendor/haraka/*` is inaccessible to IMAP clients.
- **DP3 (High):** CalDAV cross-tenant isolation enforced in `req.principalOf`, `Scheduler.localAccount`, `outboxPost`, and `sendOne`.
- **DP4 (High):** Sieve `RunLimits` expanded with `maxStringLength` (256 KiB) and `maxEditedBytes` (50 MiB), plus per-iteration `step()` accounting in `foreverypart`.
- **DP5 (Medium):** JMAP EventSource/WebSocket per-user channel cap (16), integer `ping >= 1s` floor, WebSocket `known` cache cap (256), central `checkFilterTree` (depth 16 / 256 nodes), `evaluatePointer` wildcard cap (10,000), and `Blob/upload` source cap (1,000) + incremental byte limit.
- **DP6 (Medium):** MCP `mail_save_draft` verifies `$draft` keyword before destroying `draftId`.
- **DP7 (Medium):** MCP `operatorTools` validates all Admin API URL segments through shared `segment()` guard rejecting `.`/`..`/controls.
- **DP8 (Medium):** `MemoryKv` bounded at 100,000 entries (FIFO eviction).
- **DP9 (Medium):** Bounded reply buffers in `clamav` (64 KiB), `mtahooks` NDJSON (16 MiB), `ban` RESP2 parser (16 MiB), and incremental `appendLimit` check in IMAP `CATENATE`.
- **DP10 (Low):** IMAP `#fetch` uses selected `this.#vs`; malformed percent-encoding handled cleanly across IMAP, JMAP, and DAV.

## Re-run commands

```bash
cd /Users/matt/Dev/haraka-v4-sec-deep-proto
npm run ci
```
