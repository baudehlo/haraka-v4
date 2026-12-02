# s-search: STATUS

Branch `s-search`. 08 §6.3 / WP7: the SearchIndex candidate → verify path in `@haraka/store`, the background
indexer, `@haraka/search-fts5`, `@haraka/search-postgres` (sub-agent search-pg, merged; [postgres.md](postgres.md)), the
search conformance kit and benchmark in `conformance/search/`. Decisions: [DECISIONS.md](DECISIONS.md). Requests:
[requests.md](requests.md).

## Done

- **Interface** (`packages/storage/store/src/search.ts`, row in docs/wp0/changes.md): `apply(IndexBatch)` (docs + places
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

## Numbers (macOS arm64, Node 24.22; raw output in [results/](results/) and [postgres.md](postgres.md))

Corpus: `conformance/search/bench.ts`, deterministic, English letter frequencies, Zipf words; same queries everywhere.
Hit counts are identical for FTS5, Postgres trigram and the memory index on every query (all exact).

| Engine, size | apply msg/s | index / text | rare word | rank-100 word | common word (all hit) | 3 chars | 10-char phrase |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FTS5, 100k × 1–4 KB | 738 | 4.14× (1,045 MiB) | 0.7 ms | 18 ms | 105 ms | 14 ms | 39 ms |
| FTS5, 1M × 0.1–0.4 KB | 7,481 | 5.72× (2,153 MiB) | 1.1 ms | 30 ms | 803 ms | 25 ms | 59 ms |
| Postgres pg_trgm, 100k × 1–4 KB (load 70–90) | 382 | 4.60× (1,161 MiB) | 4.3 ms | 303 ms | 2,294 ms | 798 ms | 783 ms |
| Postgres + BM25, 100k (load 70–90) | 316 | 3.18× (801 MiB) | 8.6 ms | 275 ms | 434 ms | 743 ms | 3,711 ms |

Candidate times are p50 of draining every candidate (index level). Postgres ran with the machine at load 70–90 and
FTS5 on a quiet machine: compare orders of magnitude. JMAP ranked top-20: BM25 1–75 ms, ts_rank 3–345 ms.

Through the store (store-sqlite in-process, 20k messages × 1–4 KB, 8 writers, `store-bench.ts`):

| Mode | APPEND msg/s | index behind after the burst | IMAP SEARCH (7 queries) |
| --- | --- | --- | --- |
| no index (driver scan) | 4,934 | – | 226–275 ms |
| FTS5 in the protocol process | 1,226 | 22 ms | 15–21 ms |
| FTS5 search process | 4,614 | 5.95 s | 15–22 ms |

imaptest search groups (11: search-addresses, -body, -context-update ×3, -date, -flags, -header, -partial, -sets,
-size), IMAP server over store-sqlite: **0 failed** with no index and with the FTS5 search process (base 0/166,
extensions 0/57).

## Gaps

- G1 The server (`packages/kernel/haraka/src/store-service.ts`) does not yet build a SearchIndex from `store.ini [main]
  search`: until s-server wires it (requests.md), the suite runs without an index (correct, slower).
- G2 Indexing runs in every protocol process that commits (CAS keeps it correct); a single owner per account (the
  sqlite store process, or a pg-boss job for Postgres) would avoid duplicate work.
- G3 FTS5 candidates are materialised per query (memory ∝ hits).
- G4 Tantivy and Meilisearch companions were not built or measured; semantic/vector search (pgvector) not started.
- G5 Postgres numbers were taken under load 70–90 and Postgres at 1M was skipped (~50 min per driver at that load):
  re-run `node packages/storage/search-postgres/bench/run.ts --messages 100000 --body 1000-4000` on a quiet machine.
- G6 1M was measured at the index level only; a 1M-message store-sqlite mailbox end to end was not built (disk).
- Docker image `haraka-v4-s-search-pgts:local` (505 MB, pg_textsearch) is kept for the BM25 tests; tests rebuild it
  when missing (`docker rmi haraka-v4-s-search-pgts:local` frees the space).

## Temp files

Benchmarks and tests delete what they create; I only ever removed paths with my own prefixes
(`/tmp/s-search-*`, `/tmp/haraka-search-imap-*`, `$TMPDIR/search-bench-*`, `$TMPDIR/search-pg-bench-*`), never a
shared prefix.

## Re-run

```sh
node --test packages/storage/store/test/search*.test.ts packages/storage/search-fts5/test/*.test.ts
PROPERTY_RUNS=300 node --test packages/storage/search-fts5/test/kit.test.ts
node conformance/search/bench.ts --driver fts5-process --messages 100000 --body 1000-4000 --json /tmp/fts5-100k.json
node conformance/search/store-bench.ts --messages 20000 --modes none,fts5,fts5-process
node packages/storage/search-postgres/bench/run.ts --messages 100000 --body 1000-4000 --repeat 20   # starts its own containers
# imaptest search groups: copy imaptest src/tests/search* + default.mbox into conformance/work/imaptest-search/src/tests
node conformance/search/imap-server.ts --search fts5-process --data /tmp/s-search-imap-data --port 30143 --lmtp-port 30024 &
docker run --rm --name s-search-imaptest -v $PWD/conformance/work/imaptest-search/src/tests:/tests:ro \
  dovecot/imaptest:latest host=host.docker.internal port=30143 user=imaptest pass=pass test=/tests
```

## Sources (clean-room)

RFC 9051 §6.4.4, RFC 7162, RFC 2047, RFC 8621 §4.4; SQLite FTS5 documentation (trigram tokenizer, contentless
tables); PostgreSQL pg_trgm and text search documentation; pg_textsearch README (PostgreSQL licence). No AGPL/GPL/
LGPL/EUPL source was opened.
