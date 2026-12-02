# s-search requests

## CHANGELOG.md (Unreleased)

- feat(store): SearchIndex candidate → verify path
- feat(store): background search indexing after commit
- feat(search-fts5): FTS5 trigram SearchIndex
- feat(search-postgres): pg_trgm + tsvector SearchIndex

## s-server: wire the search index (packages/kernel/haraka/src/store-service.ts, create-server.ts)

`store.ini [main] search` already defaults to `fts5`. Please build the `SearchIndex` from it and pass it to
`createStoreService({ ..., search })`; the service then indexes in the background after every commit.

| `search =` | build | close on drain |
| --- | --- | --- |
| `fts5` (default) | `startFts5Process({ dir: <root>/store/search })` from `@haraka/search-fts5` (one search process; never in the protocol process) | `index.close()` |
| `fts5-inline` | `createFts5SearchIndex({ dir })` (tests, `nodes=0` small installs) | `index.close()` |
| `postgres` | `await createPostgresSearchIndex({ connectionString, schema, ranking })` from `@haraka/search-postgres` (cluster default; async: it migrates; `ranking = bm25` needs pg_textsearch preloaded and a superuser for `CREATE EXTENSION`) | `index.close()` |
| `none` | omit `search` (every text SEARCH scans the mailbox's stored indexes) | |

Also `CreateServerOptions.store.search` is declared but not passed to `createStoreService` in create-server.ts.
Optional: `onSearchError: (account, err) => log.warn(...)` with the account in the log context.

## s-imap: IMAP SEARCH

Nothing to change. `AccountStore.search(mailbox, query)` and `searchAccount` (MULTISEARCH) plan the query: text and
HEADER leaves go to the index, the rest is evaluated on rows, and every message above the index watermark is
verified too, so results are exactly RFC 9051 §6.4.4 (case-insensitive substring) on every driver. Notes:

- Keep compiling SEARCH keys to `SearchQuery` as today (`{ key: 'text', field, value }`, `{ key: 'header', name, value }`).
- Terms shorter than three characters (after folding) are not narrowed by FTS5: such a query falls back to the full
  scan. They are correct, only slower.
- SORT and THREAD with a text criterion use the same path (`sort`/`thread` call `search`).

## s-jmap: Email/query `text`, `body`, `subject`, `from`, …

Nothing to change: `searchAccount(null, query)` already goes through the index. For the `text` filter, an OR of
`from`/`to`/`cc`/`bcc`/`subject`/`body` leaves is narrowed per leaf. `SearchIndex.ranked` (Postgres, tsvector
`ts_rank`) is available for relevance order later; IMAP never uses it.
