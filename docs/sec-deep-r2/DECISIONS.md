# sec-deep-r2 decisions

## D1: Shared `readLimitedText` helper in `@haraka/core/public-net`
- **Decision:** Add `readLimitedText(res, maxBytes, signal?)` to `@haraka/core/public-net` and use it in Rspamd (`1 MiB`) and ACME (`1 MiB`).
- **Why:** Prevents unbounded `res.json()` / `res.text()` buffering across outbound HTTP clients at one shared choke point.
- **Alternative:** Inline per-client chunk readers in each package.
- **How to change:** Replace callers or adjust per-client byte limits (`MAX_RSPAMD_RESPONSE_BYTES`, `MAX_ACME_RESPONSE_BYTES`).

## D2: Cap FTS5 trigram narrowed terms at 64 characters (`MAX_TRIGRAM_TERM_CHARS`)
- **Decision:** Return `false` from `narrows` for NUL-containing terms and terms > 64 characters, and truncate `phrase` at 64 characters if `candidates()` is called directly.
- **Why:** SQLite FTS5 trigram `MATCH` exhibits severe CPU amplification (~4 s for 1000-char repeated-character terms across 50 matching rows); 64 chars keeps queries fast (<120 ms worst-case) while letting the planner fall back to exact JS substring verification for longer terms with zero semantic loss.
- **Alternative:** Reject long search terms with IMAP `NO` / JMAP error (breaks RFC 9051 / 8621 exact search semantics).
- **How to change:** Tune `MAX_TRIGRAM_TERM_CHARS` in `packages/storage/search-fts5/src/account-index.ts`.

## D3: Cap TLS-RPT `rua` fan-out at 8 URIs and 8 `mailto:` recipients per domain
- **Decision:** Cap `parseTlsRptRecord` at `MAX_RUA_URIS = 8` and each `mailto:` URI at `MAX_MAILTO_RECIPIENTS = 8`.
- **Why:** Prevents a hostile recipient domain's `_smtp._tls` TXT record from amplifying outbound HTTP/SMTP traffic while covering all realistic multi-collector setups.
- **Alternative:** Unlimited fan-out or configurable cap in `outbound.ini`.
- **How to change:** Adjust constants in `packages/services/outbound/src/tls-rpt-send.ts`.

## D4: Bound `memoryStsCache` at 10,000 domains with LRU eviction
- **Decision:** Default `memoryStsCache(maxEntries = 10_000)` with LRU promotion on `get` and oldest-key eviction on `set`.
- **Why:** Eliminates unbounded memory growth when outbound runs without a Redis KV cache.
- **Alternative:** Unbounded map or TTL-only sweep.
- **How to change:** Pass `maxEntries` to `memoryStsCache(maxEntries)` or adjust `DEFAULT_STS_CACHE_ENTRIES`.
