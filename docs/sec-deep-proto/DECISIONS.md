# sec-deep-proto decisions

## D1. Centralized JMAP filter complexity limits in `dispatch.ts`
- **Decision:** Enforce `MAX_FILTER_DEPTH = 16` and `MAX_FILTER_NODES = 256` inside `dispatch.ts` (`checkObjectLimits`) for every `*/query` and `*/queryChanges` call rather than duplicating checks in each query handler.
- **Why:** Guarantees uniform protection across Email, Mailbox, ContactCard, AddressBook, Calendar, CalendarEvent, Principal, and future types.
- **Alternative:** Per-handler limits in `mail/query.ts`, `contacts.ts`, `calendars/events.ts`, `principals.ts`.
- **How to change:** Adjust `MAX_FILTER_DEPTH` / `MAX_FILTER_NODES` constants in `packages/protocols/jmap/src/dispatch.ts`.

## D2. Sieve `maxStringLength` and `maxEditedBytes` defaults
- **Decision:** Default `maxStringLength` to `256 KiB` and `maxEditedBytes` to `50 MiB` in `DEFAULT_RUN_LIMITS`, configurable via `RunLimits`.
- **Why:** `256 KiB` is 4x `maxVariableLength` (accommodating legitimate multi-variable templates and MIME text) while stopping `${a}${a}...` amplification; `50 MiB` matches IMAP's default `APPENDLIMIT`.
- **Alternative:** Reuse `maxVariableLength` directly for templates (too tight if callers set small variable limits for truncation tests).
- **How to change:** Pass `limits: { maxStringLength, maxEditedBytes }` to `run()` or `createSieveRunner()`.

## D3. Cross-tenant CalDAV scheduling falls back to iMIP
- **Decision:** Scope `Scheduler.localAccount` by tenant so cross-tenant attendees are treated as external and delivered via iMIP mail rather than direct local store writes.
- **Why:** Preserves full tenant isolation, `dav.ini [scheduling] inbound` policy, and DKIM/spam checks between tenants on a multi-tenant server.
- **Alternative:** Apply `dav.ini` inbound policy inside local `apply()` — still leaks cross-tenant existence and bypasses mail-path scanning.
- **How to change:** Update `localAccount` / `sendOne` in `packages/protocols/dav/src/scheduling/scheduler.ts`.

## D4. JMAP push channel cap per user
- **Decision:** Cap concurrent EventSource + WebSocket push channels per user at `16` (`MAX_PUSH_CHANNELS_PER_USER`), returning HTTP `429` beyond it.
- **Why:** Accommodates multiple browser tabs and devices per user while preventing single-user connection/watcher exhaustion.
- **Alternative:** Make it a `jmap.ini` setting (can be promoted later without changing the cap logic).
- **How to change:** Adjust `MAX_PUSH_CHANNELS_PER_USER` in `packages/protocols/jmap/src/server.ts`.

## D5. `MemoryKv` default entry cap
- **Decision:** Cap `createMemoryKv` at `100_000` entries with FIFO eviction on `set`/`incr`.
- **Why:** Protects single-process deployments against OOM under distributed auth floods while holding ~100k active IPs/accounts (~10–15 MB).
- **Alternative:** Reject writes when full (would silently disable auto-ban for new attackers).
- **How to change:** Pass `maxEntries` as the third argument to `createMemoryKv(clock, sweepMs, maxEntries)`.
