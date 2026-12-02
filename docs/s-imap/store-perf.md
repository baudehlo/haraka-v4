# store-sqlite at 100k messages (08 §10 M4)

Branch `s-imap-store`. Goal: on a 100,000-message INBOX with store-sqlite in-process, SELECT <= 50 ms, `UID FETCH 1:*
(FLAGS)` without an event-loop block over 5 ms, header SEARCH (SUBJECT, FROM, HEADER) <= 200 ms. The causes were
measured by s-imap-perf (`conformance/imap/perf.ts`).

## Changes

- **Schema v2** (`packages/storage/store-sqlite/src/schema.ts`, `V1_TO_V2`). The `message` row no longer holds the index
  (avg 8.2 KB), so status, UID and flag reads scan rows of ~150 bytes. The index moves to `message_index` without
  `text.body`; `message_body` holds the body text once; `message_search` holds the decoded subject, from, to, cc, bcc,
  the header fields (JSON) and the sent date. `message_keywords` is a partial index over rows whose flags hold a
  keyword; `message_status` covers the STATUS counts. Children reference `message(id) ON DELETE CASCADE`.
- **Migration**: one transaction; `message` is rebuilt, because `ALTER TABLE DROP COLUMN` left the slim rows spread
  over the old pages (222 MB for 100k rows, against 14.5 MB rebuilt). 100k messages: about 20 s (measured 4.0 s for
  20k under load 50). The file keeps the old pages as free pages (1.9 GB until reused; `VACUUM` gives 1.07 GB). The
  server does not VACUUM: it needs the file's size again in free disk and holds the file exclusively.
- **SQL prefilter for search** (`SqliteTables.search`, the new `Tables.search`). Text and header keys become
  `instr(lower(column), needle)` over `message_search` or `message_body`; `\Seen`/`\Deleted` become column tests;
  `and`/`or` combine, `not` and the other keys do not narrow. The engine checks every candidate with `matchesQuery`,
  so the prefilter only needs to be a superset:
  - `lower()` folds ASCII only, so a non-ASCII needle (after JavaScript lowercasing) gets no prefilter; its rows are
    still read from the search columns, never from the full index.
  - JavaScript lowercases U+0130 to "i̇" and U+212A to "k": the column is folded with `replace` when the needle holds
    an i or a k (`packages/storage/store-sqlite/test/search.test.ts` fails without it).
  - JSON escapes per character, so the escaped needle is a substring of the escaped header JSON whenever the value
    holds the needle.
  - One step examines 2,000 messages (250 when it reads the body) and returns at most a page of candidates.
- **`MailboxStatus.firstUnseen`** (memory, sqlite, postgres), from the counts query. IMAP rev1 SELECT/EXAMINE can
  send `[UNSEEN n]` from it instead of a flag search; that search is most of the remaining rev1 SELECT time.
- **Paged meta** (`StoreEngine.metaPage`): `meta` reads small ranges by UID and large ones by range scan, a page at a
  time; it never loads all UIDs in one step.
- UIDs come back as one `json_group_array` (4 ms for 100k, against 14-18 ms with one row array per UID).
- Memory driver: each engine step runs on its own loop turn (`setImmediate`); `scan` binary-searches a cached sorted
  UID array (it walked the map from the start on every page).

## Numbers

Apple M4 Pro, 12 cores, Node 24.22.1, macOS. The machine was shared: load average 23.5 49.7 47.6 (before) and
24.6 44.5 46.1 (after), up to 94 during later runs, so wall times and block maxima vary by 2-5x between
runs; CPU time is steadier. `node conformance/imap/perf.ts --messages 100000 --store sqlite --data <dir> --keep`,
median of 5 runs; "after" is e25f593 on the migrated and vacuumed file.

| command | before: wall / CPU ms | after: wall / CPU ms | after, longest block ms |
| --- | --- | --- | --- |
| select | 408 / 414 | 123 / 94 | 24.3 |
| select-rev2 | 144 / 143 | 24 / 25 | 14.3 |
| examine | 328 / 344 | 69 / 70 | 11.9 |
| status | 122 / 120 | 12 / 12 | 11.2 |
| fetch-flags | 387 / 426 | 255 / 269 | 6.6 |
| search-subject | 1560 / 1561 | 74 / 83 | 6.0 |
| search-from | 1462 / 1534 | 68 / 76 | 5.1 |
| search-message-id | 1536 / 1574 | 138 / 137 | 11.2 |
| search-unseen | 471 / 311 | 53 / 58 | 8.9 |

`select` and `examine` are rev1: they include the IMAP session's flag search for `[UNSEEN n]` (the `search` store
call, 45-196 ms); `select-rev2` is the store part. Budgets met after: SELECT (rev2, and rev1 once the session uses
`firstUnseen`), all three header searches. The FETCH block measured 5.1-6.6 ms; the store's own steps for it take
at most 2.3 ms CPU (below), the rest is the IMAP session and the scheduler of a loaded machine.

Store steps alone (`node conformance/store/sqlite-steps.ts --dir <dir>/meta --runs 9`, after 5c8f203, load 92):
every engine call engineDriver makes, timed one by one.

| operation | steps | results | total CPU ms | longest step CPU ms | total wall ms | longest step wall ms |
| --- | --- | --- | --- | --- | --- | --- |
| status | 1 | 100000 | 10 | 9.6 | 12 | 12.3 |
| uids | 1 | 100000 | 5 | 4.8 | 6 | 6.3 |
| meta 1:* flags | 201 | 100000 | 189 | 2.3 | 565 | 115.4 |
| search subject | 51 | 7709 | 111 | 17.6 | 243 | 52.3 |
| search from | 51 | 5058 | 98 | 4.6 | 203 | 38.2 |
| search message-id | 51 | 1 | 110 | 5.1 | 398 | 78.4 |
| search unseen | 51 | 19890 | 63 | 2.9 | 229 | 73.2 |

Process CPU time includes V8's GC threads, so one step with a collection can read high (search subject 17.6 ms).

## Left

- `status` is one step of 6-10 ms (an index scan of every row of the mailbox) and `uids` one of ~5 ms: over the
  5 ms step rule at 100k. Per-mailbox counters kept by the engine (messages, unseen, deleted, size) would make status
  constant time; `uids` could be paged like `meta`.
- BODY/TEXT search reads every body (~5 KB each): ~0.9 s for 100k. FTS5 trigram over `message_body` (and the
  header text) is the next step if a budget asks for it; s-imap-perf measured 0.4-3 ms for headers.
- `sort` and `setFlags`/`expunge`/`copy` over a whole mailbox still load all UIDs in one step.
- Store-process (RPC) mode was not measured here; it adds ~16 µs per call (docs/t2-store/STATUS.md).

## Checks

Driver kit unchanged and green for memory, sqlite (in-process and store processes) and postgres (its own `postgres:17`
container, removed after); additive kit checks: `firstUnseen` in the contract, index round trip and subject/body/
header search after the v1 upgrade. Crash kit: 50 + 50 kill -9 runs, 0 failures. New:
`packages/storage/store-sqlite/test/search.test.ts` (memory and sqlite give the same results over 4,507 messages for case
folding, escaping, non-ASCII, and/or/not, and the same meta pages for sparse and dense UID sets).
