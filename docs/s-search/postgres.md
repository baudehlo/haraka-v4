# @haraka/search-postgres

`createPostgresSearchIndex({ connectionString | pool, schema?, ranking?: 'tsvector' | 'bm25' })` returns a
`SearchIndex` (08 §6.3) that lives in PostgreSQL. It passes `conformance/search/kit.ts` unchanged under both rankings.

## Design

- **Tables** (in `schema`, default `haraka_search`): `docs` (account, EMAILID, the seven `searchDocument` columns,
  folded), `places` (account, mailbox, uid → EMAILID; PK account+mailbox+uid, index account+id), `watermark`
  (account, modseq). Every text column is `COLLATE "C"`: `LIKE` compares code points and `ORDER BY mailbox` is the
  code-point order the memory index uses.
- **Migrations**: numbered, frozen DDL in `MIGRATIONS`, applied in one transaction under a database-wide advisory lock
  (`CREATE EXTENSION IF NOT EXISTS` races across schemas). `createPostgresSearchIndex` is async and migrates before it
  resolves. The ranking index (tsvector column + GIN, or the BM25 index) is outside the numbered migrations: it follows
  the `ranking` option and is created when `to_regclass` says it is missing (an unconditional `ALTER TABLE … IF NOT
  EXISTS` would take an ACCESS EXCLUSIVE lock at every start).
- **Extensions** go in `public` (dropping one index schema must not drop pg_trgm under the others); the DDL and
  queries name the schema the extension is actually in, read from `pg_extension`.
- **Substring**: one pg_trgm GIN index per folded column; a term is `col LIKE '%' || escaped || '%'` with `\ % _`
  escaped. `text` = headers OR body, `header` = the headers column (the planner verifies it). Exact on folded text, so
  `capabilities().substring = true`; `narrows(term)` = non-empty, no NUL, well-formed UTF-16.
- **NUL and lone surrogates**: Postgres text cannot hold NUL and pg sends a lone surrogate as U+FFFD, so both are
  stored as `FIELD_SEPARATOR` (U+FFFF). An exact term never contains U+FFFF (`exactTerm`), so exactness holds; terms
  containing NUL or a lone surrogate are not narrowed (the planner scans).
- **apply()**: one transaction. `INSERT … ON CONFLICT DO NOTHING` then `SELECT … FOR UPDATE` on the watermark row is the
  compare-and-set; a mismatch returns the current watermark. Placements in order (runs of adds as one `unnest`
  insert, removes by UID range, drops by mailbox), then docs as one `json_to_recordset` insert of only the ids that
  have a place (`ON CONFLICT DO NOTHING`: an id the index holds keeps its text), then delete docs of touched ids with
  no place left. `reset` sets the row to 0 and keeps it: it is the lock a racing apply waits on.
- **candidates()**: one `REPEATABLE READ` read-only transaction, a `NO SCROLL` cursor over the places⋈docs join
  ordered by mailbox, uid, fetched 500 rows at a time, `cursor_tuple_fraction = 1`. The first version used keyset
  paging (`(mailbox, uid) > (…)`, LIMIT 500): every page re-ran the trigram match, and with a LIMIT the planner
  preferred walking `places` in order and filtering every body. A consumer that stops early rolls the cursor back.
- **ranked()**: `subject`/`body`/`text` terms are token terms
  (`websearch_to_tsquery('simple', value)` against the subject + first 100 000 body characters; a subject term must
  also match `to_tsvector(subject)`); `from`/`to`/`cc`/`bcc`/`header` terms filter as substrings. A body term can match
  a subject-only word. Mailbox filter via `EXISTS` on places.
  - `tsvector`: stored generated column `to_tsvector('simple', subject || ' ' || left(body, 100000))` + GIN,
    `ts_rank` with the token values OR'ed, ties by EMAILID. The 100 000-character cut keeps a tsvector under its 1 MB
    limit (the message index keeps up to 1 MiB of text).
  - `bm25`: pg_textsearch `CREATE INDEX docs_bm25 … USING bm25 ((subject || ' ' || left(body, 100000))) WITH
    (text_config = 'simple')`, `ORDER BY expr <@> to_bm25query(q, 'schema.docs_bm25') LIMIT n` (ascending on the
    operator, so the ordered BMW index scan applies), score = −`<@>`. The token filter is re-checked per row with
    `to_tsvector`. No tsvector column under bm25.
- `sizes()` (per table and index) and `analyze()` (refresh planner statistics) are extras for operators and the
  benchmark.

## Decisions

- **The index is one shared table set, not partitioned by account.** The trigram and BM25 indexes are global; the
  account is a filter (bitmap AND for trigram, post-filter for BM25). Fine for one large account or many small ones at
  moderate scale; a large multi-tenant install would want hash partitioning by account (not built).
- **One trigram index per column** (7), not one over a concatenation: simplest exact plan; the small columns cost
  little (from/to/cc/bcc/subject together ≈ 41 MiB at 100k).
- **No error mapping to `StoreError`**: pg errors propagate; the indexer retries from the watermark and a failed
  search becomes a protocol-level temporary failure.
- **Statistics**: right after a bulk load (rebuild, benchmark) there are no planner statistics until autovacuum runs.
  BM25 ranking is then planned as a sequential scan with standalone scoring: measured 700–1100 ms per query at 5 000
  messages, 2–7 ms after `ANALYZE`. Call `analyze()` after a rebuild. The benchmark driver calls it before the first
  query.
- `createPostgresSearchIndex` is async (migrations). `storeDriversExtensionPoint` factories may return a promise.
- A pool passed in is not closed by `close()`.

## pg_textsearch (BM25)

- Built: `packages/storage/search-postgres/docker/Dockerfile`, `FROM postgres:17`, pg_textsearch **v1.6.0** compiled in a build
  stage (`make`, `make install DESTDIR`), and `shared_preload_libraries = 'pg_textsearch'` appended to
  `postgresql.conf.sample` (so it survives the `-c` arguments `startPostgres` passes). Tag
  `haraka-v4-s-search-pgts:local` (`BM25_IMAGE`), about 505 MB, first build about 2 minutes. `test/bm25.test.ts` and
  `test/bench.test.ts` build it when it is missing; there is no skipped test.
- `CREATE EXTENSION pg_textsearch` needs the library preloaded and, unlike pg_trgm, a superuser.
- Licence: PostgreSQL (read from its LICENSE). It runs inside the Postgres server; nothing is linked into Haraka.

## Benchmark (`conformance/search/bench.ts`, `packages/storage/search-postgres/bench/run.ts`)

`node packages/storage/search-postgres/bench/run.ts --messages 100000 --body 1000-4000 --repeat 20` runs `benchIndex` (the
English-letter-frequency corpus of s-search, batches of 500) for `postgres` and `postgres-bm25`, each on a throwaway
container (data on tmpfs), then prints per-relation sizes and `ranked()` latency (limit 20). Raw output:
`docs/s-search/results/postgres-100k.txt`.

**Caveat: measured 2026-11-29 with the machine at load average 70–90 (several agents' CI and benchmarks, swap
full).** Absolute times are inflated and noisy (the same `body common word` query: 2294 ms p50 in one run, 434 ms in
the other); compare orders of magnitude, and re-run on a quiet machine before deciding. 1M messages was skipped:
at ~350 msg/s it needs about 50 minutes per driver.

### postgres (pg_trgm + tsvector)

postgres: 100000 messages, 252.1 MiB text, 382 msg/s, index 1160.6 MiB (4.60× text)
| query | hits | p50 ms | p95 ms |
| --- | --- | --- | --- |
| body common word | 100000 | 2293.7 | 6231.3 |
| body rank-100 word | 29192 | 303.4 | 688.0 |
| body rank-20000 word | 112 | 4.3 | 9.5 |
| body absent word | 0 | 1.9 | 3.4 |
| body 3 chars | 27710 | 797.9 | 1062.1 |
| body 10-char phrase | 17358 | 782.8 | 992.7 |
| body non-latin | 662 | 7.3 | 11.5 |
| subject rank-100 word | 624 | 4.2 | 7.6 |
| from address | 20 | 3.0 | 5.0 |
| text rank-5000 word | 544 | 8.7 | 13.0 |

| relation | size |
| --- | --- |
| docs | 1146.4 MiB |
| docs_bcc_trgm | 0.9 MiB |
| docs_body_trgm | 334.7 MiB |
| docs_cc_trgm | 0.9 MiB |
| docs_from_trgm | 13.7 MiB |
| docs_headers_trgm | 36.2 MiB |
| docs_pkey | 4.4 MiB |
| docs_subject_trgm | 18.2 MiB |
| docs_to_trgm | 8.1 MiB |
| docs_tsv | 90.6 MiB |
| places | 14.2 MiB |
| places_id | 4.5 MiB |
| places_pkey | 3.9 MiB |
| schema_version | 0.0 MiB |
| watermark | 0.1 MiB |
| watermark_pkey | 0.0 MiB |

| ranked() query, limit 20 | hits | p50 ms | p95 ms |
| --- | --- | --- | --- |
| body common word | 20 | 173.3 | 208.6 |
| body rank-100 word | 20 | 247.0 | 474.8 |
| body rank-20000 word | 20 | 2.6 | 13.0 |
| body absent word | 0 | 3.9 | 47.8 |
| body 3 chars | 20 | 3.8 | 35.0 |
| body 10-char phrase | 20 | 344.7 | 525.1 |
| body non-latin | 0 | 2.9 | 6.8 |
| subject rank-100 word | 20 | 77.4 | 182.3 |
| text rank-5000 word | 20 | 6.3 | 23.3 |

### postgres-bm25 (pg_trgm + pg_textsearch)

postgres-bm25: 100000 messages, 252.1 MiB text, 316 msg/s, index 801.2 MiB (3.18× text)
| query | hits | p50 ms | p95 ms |
| --- | --- | --- | --- |
| body common word | 100000 | 433.6 | 1348.0 |
| body rank-100 word | 29192 | 274.5 | 520.7 |
| body rank-20000 word | 112 | 8.6 | 56.4 |
| body absent word | 0 | 2.1 | 9.6 |
| body 3 chars | 27710 | 743.4 | 1491.9 |
| body 10-char phrase | 17358 | 3710.7 | 6412.0 |
| body non-latin | 662 | 19.5 | 104.4 |
| subject rank-100 word | 624 | 32.0 | 72.2 |
| from address | 20 | 15.0 | 139.2 |
| text rank-5000 word | 544 | 33.1 | 98.1 |

| relation | size |
| --- | --- |
| docs | 787.0 MiB |
| docs_bcc_trgm | 0.8 MiB |
| docs_bm25 | 152.5 MiB |
| docs_body_trgm | 299.3 MiB |
| docs_cc_trgm | 0.8 MiB |
| docs_from_trgm | 14.4 MiB |
| docs_headers_trgm | 37.2 MiB |
| docs_pkey | 4.4 MiB |
| docs_subject_trgm | 18.5 MiB |
| docs_to_trgm | 8.1 MiB |
| places | 14.2 MiB |
| places_id | 4.5 MiB |
| places_pkey | 3.9 MiB |
| schema_version | 0.0 MiB |
| watermark | 0.1 MiB |
| watermark_pkey | 0.0 MiB |

| ranked() query, limit 20 | hits | p50 ms | p95 ms |
| --- | --- | --- | --- |
| body common word | 20 | 28.3 | 65.7 |
| body rank-100 word | 20 | 19.0 | 61.1 |
| body rank-20000 word | 20 | 9.8 | 28.9 |
| body absent word | 0 | 1.1 | 3.9 |
| body 3 chars | 20 | 7.7 | 20.8 |
| body 10-char phrase | 20 | 73.1 | 274.3 |
| body non-latin | 0 | 2.6 | 52.3 |
| subject rank-100 word | 20 | 51.6 | 142.7 |
| text rank-5000 word | 20 | 11.9 | 40.5 |

### Reading

- apply: 316–382 msg/s under load (1 700 msg/s at 5 000 messages on a quieter moment). GIN maintenance of the body
  trigram index dominates.
- Size: 4.6× text with tsvector, 3.2× with BM25. The body trigram index is 300–335 MiB for 252 MiB of text; the stored
  tsvector column plus its GIN index cost more than the BM25 index (153 MiB).
- candidates: rare words, absent words, subject, from and text queries are single-digit ms. Common words and 3-char
  terms return tens of thousands of candidates and take hundreds of ms to seconds: that is the size of the answer
  (every row is shipped to the planner), not the lookup.
- ranked (limit 20): BM25 is 1–75 ms p50 for body queries; ts_rank must score every match, so common words cost
  170–350 ms.

## Tests

`test/kit.test.ts` (conformance kit, postgres:17), `test/bm25.test.ts` (kit + BM25 ranking, pg_textsearch image),
`test/driver.test.ts` (migration idempotence and version refusal, schema-name check, caller pool left open, LIKE
escaping of `% _ \`, NUL and lone surrogates, empty AND/OR, early-stopped reader releases its connection, racing
apply from two pools on one account, repeated adds and UID-range removes, rollback of a failed batch, aborted
signals, ts_rank order and filters, sizes), `test/bench.test.ts` (bench drivers agree with the memory index's hit
counts). One container per test file via `lazyPostgres`/`lazyPgts`, a fresh schema per index.

## Sources

PostgreSQL documentation (pg_trgm, text search, `DECLARE`/`FETCH`), node-postgres, the pg_textsearch README
(PostgreSQL licence), and this repo's `packages/storage/store-postgres` patterns. No ParadeDB pg_search or VectorChord source
was opened.
