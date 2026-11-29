# s-search: STATUS

Branch `s-search`. 08 §6.3 / WP7: the SearchIndex candidate → verify path in `@haraka/store`, the background
indexer, `@haraka/search-fts5`, `@haraka/search-postgres` (sub-agent search-pg, [postgres.md](postgres.md)), the
search conformance kit and benchmark in `conformance/search/`. Decisions: [DECISIONS.md](DECISIONS.md). Requests:
[requests.md](requests.md).

## Done

- **Interface** (`packages/store/src/search.ts`, row in docs/wp0/changes.md): `apply(IndexBatch)` (docs + places
  from the change log + watermark, compare-and-set), `candidates` → `(mailbox, uid)` pages, `narrows(term)`,
  `watermark` = applied change-log position.
- **Planner** (`search-planner.ts`): text/HEADER leaves → index candidates (AND intersects, OR unions, NOT only
  spares text reads); plus every message with modseq > watermark; verify with `matchesQuery`; exact nodes of a
  `substring` index are replaced by UID sets so verify reads no message index for them. `search` and
  `searchAccount` (JMAP, MULTISEARCH) use it; queries the index cannot narrow fall back to the old full evaluation.
- **Background indexer** (`search-indexer.ts`): per-account single-flight catch-up kicked after every commit and on
  `open`; pages of the change log ending on whole MODSEQs; reads text from the stored MessageIndex (decoded by
  `@haraka/message-index`); rebuild after `expired`; failures reported through `onSearchError` and retried on the next
  commit.
- **Memory index** (`memory/search.ts`): the reference implementation.
- **search-fts5**: per-account FTS5 trigram file, exact on folded text for ≥ 3 characters; in-process
  (`createFts5SearchIndex`) or one search process (`startFts5Process`, refork on exit, calls in flight fail with
  SEARCH_UNAVAILABLE).
- **Conformance kit** (`conformance/search/kit.ts`): CAS and idempotency, folded substrings per field, place/text
  lifecycle (copy, move inside one batch, expunge, mailbox drop, reset), paging order, a superset/exactness property,
  the charset + encoded-word corpus through the store (`corpus.ts`: UTF-8, ISO-8859-1, KOI8-R, windows-1252,
  Japanese base64, HTML-only, multipart with attachment, encoded display names, split encoded words, folded headers),
  and a differential property: random appends/copies/moves/flags/expunges/mailbox re-creation/tombstone trims with
  random index lag, every SEARCH and account-wide search equal to the store without an index. A planted bug (scan
  above watermark + 1000) is caught in one run.
- **Benchmarks**: `conformance/search/bench.ts` (index level: deterministic Zipf corpus, query set, size, apply
  throughput) and `conformance/search/store-bench.ts` (store-sqlite + background indexing: APPEND msg/s, catch-up,
  SEARCH latency through the planner).

## Numbers

(see below; filled in as the runs finish)

## Gaps

- G1 imaptest search groups not yet run against the IMAP service with an index wired (needs s-server's
  `store.ini [main] search` wiring, requests.md).
- G2 Indexing runs in every protocol process that commits (CAS keeps it correct); a single owner per account (the
  sqlite store process, or a pg-boss job for Postgres) would avoid duplicate work.
- G3 FTS5 candidates are materialised per query (memory ∝ hits).

## Re-run

```sh
node --test packages/store/test/search*.test.ts packages/search-fts5/test/*.test.ts
PROPERTY_RUNS=300 node --test packages/search-fts5/test/kit.test.ts
node conformance/search/bench.ts --driver fts5-process --messages 100000 --body 1000-4000 --json /tmp/fts5-100k.json
node conformance/search/store-bench.ts --messages 20000 --modes none,fts5-process
```

## Sources (clean-room)

RFC 9051 §6.4.4, RFC 7162, RFC 2047, RFC 8621 §4.4; SQLite FTS5 documentation (trigram tokenizer, contentless
tables); PostgreSQL pg_trgm and text search documentation; pg_textsearch README (PostgreSQL licence). No AGPL/GPL/
LGPL/EUPL source was opened.
