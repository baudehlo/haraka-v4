# @haraka/store

The mail store layer: `AccountStore`/`StoreService` and the four driver interfaces (mail store, blob store, search
index, notifier), the shared store engine, the groupware store service, and in-memory drivers. The server's built-in
`store` service (in `haraka`) creates it in the server process; IMAP, POP3, JMAP, ManageSieve, the deliver step and
DAV reach it through `storeServiceRef` and `groupwareServiceRef`.

## What it does

- `createStoreService` builds `StoreService` (`open`, `ensureAccount`, `deleteAccount`, `verify`, `gc`, `close`) and
  per-account `AccountStore`s over a `MailStoreDriver`, a `BlobStore`, a `Notifier` and a message indexer.
- Builds the message index while APPEND/LMTP bytes stream through `blobWriter()` to the blob store.
- Mailboxes (create, rename, delete, subscriptions, special-use, JMAP role and sort order), flags and keywords, COPY,
  MOVE, EXPUNGE, REPLACE, ACL and METADATA storage, QRESYNC SELECT, `changesSince` over the change log.
- Pages STORE (one MODSEQ per page); publishes a beacon after every commit; fires the store observe hooks
  (`message_appended`, `flags_changed`, `message_moved`, `message_expunged`, `mailbox_changed`) through `onEvent`.
- Resolves IMAP sections to blob ranges and decodes BINARY (base64, quoted-printable).
- SEARCH: driver-side keys, then `SearchIndex` candidates verified against stored text plus a scan above the index
  watermark, so index lag never causes a miss; without an index, text keys scan every message. A background
  `SearchIndexer` feeds the index from the change log after each commit.
- SORT and THREAD (ORDEREDSUBJECT, REFERENCES).
- Thread IDs: hash of account and conversation root, set at store time (decision N5), with `ThreadAssigner` joining
  replies to a recently stored parent.
- `StoreEngine`: the 08 §6.1 semantics (UID/MODSEQ rules, tombstones, quota counters) once, over synchronous tables;
  in-memory and SQLite drivers implement the tables.
- `verify` (driver and referenced blobs) and `gc` (mark, then `BlobStore.sweep` with a grace period).
- Driver-neutral `backupAccount`/`restoreAccount` (`AccountDump`; restored mailboxes get new UIDVALIDITYs).
- Groupware: `GroupwareEngine` and `createGroupwareService` (collections, byte-exact objects, ETags, Schedule-Tag,
  the UID rule, limits, quota, sync tokens, tombstones, index-only queries) over a `GroupwareDriver`.

## Public API

- Refs: `storeServiceRef` (`store.service`, a `StoreService`); `storeDriversExtensionPoint` (`store.drivers`:
  `mailStore`, `blobStore`, `searchIndex`, `notifier` registration by name).
- `createStoreService(options)`: `driver`, `blobs`, `notifier`, `indexer`, `onEvent`, `search`,
  `indexInBackground`, `onSearchError`, `pageSize`, `maxMessageSize`, `defaultMailboxes`, `gcGraceMs`.
- In-memory drivers: `createMemoryDriver`, `createMemoryBlobStore`, `createInProcessNotifier`, the memory search
  index, `MemoryTables`, `createMemoryGroupwareDriver`, `MemoryGroupwareTables`.
- Engine: `StoreEngine`, `engineDriver`, `GroupwareEngine`, `engineGroupwareDriver`, `createGroupwareService`.
- Search: `createSearchIndexer`, `searchWithIndex`, `foldText` and the planner helpers.
- Helpers: `UidSet` codecs, flag normal form, mailbox names, the `SearchQuery` evaluator, `orderedSubject`,
  `references`, `threadIdFor`, `ThreadAssigner`, `sectionRange`, `resyncBeacon`/`isResyncBeacon`, `beaconMatches`,
  `backupAccount`, `restoreAccount`, `DEFAULT_MAILBOXES`, `OWNER_RIGHTS`.
- Errors: `StoreError` with codes mapped to RFC 5530 response codes.
- Types: `AccountStore`, `StoreService`, `MailStoreDriver`, `AccountDriver`, `BlobStore`, `SearchIndex`,
  `Notifier`, `MailboxSet`, `ChangeBeacon`, `Change`, `ChangesResult`, `StoreHooks`.
- `storeConfigShape`, `StoreConfig`.
- Sharing contract (docs/s0-share/DESIGN.md §3; implemented by WP-S1): `sharingServiceRef` (`store.sharing`),
  `SharingService`, `MailView`, `GroupwareView`, `Actor`, `AccountShare`, `ShareEvent`, `PrincipalResolver`,
  `AccountSharingDriver`, `ShareIndexDriver`; `MailStoreDriver.open(account, signal, { perUser })`. The enforcement
  matrix: `ENFORCEMENT_MATRIX`, `expandMatrix`, `matrixMarkdown`.

## Configuration

`store.ini` (`storeConfigShape`; the server adds driver sections, see `haraka`):

| Key | Default |
| --- | --- |
| `[main] driver` | `sqlite` |
| `[main] blob` | `fs` |
| `[main] search` | `fts5` |
| `[main] notifier` | `in-process` |
| `[main] max_message_size` | `50MB` |
| `[processes] count` | `2` (store-sqlite store processes) |
| `[processes] socket_dir` | unset |
| `[limits] page_size` | `500` (driver statements and STORE pages) |
| `[limits] group_commit_window` | `2ms` (store-sqlite) |
| `[defaults] mailboxes` | `INBOX,Sent,Drafts,Trash,Junk,Archive` (special use by name) |

The server's `store` service selects drivers by these names (built-in ones and those registered through
`storeDriversExtensionPoint`); see `haraka`.

## Standards

The store side of RFC 9051 and 3501, 7162 (CONDSTORE/QRESYNC), 4315 (UIDPLUS), 6851 (MOVE), 8508 (REPLACE), 5256
(SORT/THREAD), 5464 (METADATA), 4314 (ACL storage), 6154 (special-use), 8474 (OBJECTID), 8514 (SAVEDATE), 5032,
3516 (BINARY), 4469 (CATENATE part resolution) and 5530 (response codes). Groupware: RFC 4791, 6352, 6578, 6638.

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/config`, `@haraka/message-index`, `@haraka/groupware`.
- Used by: `haraka`, `imap`, `pop3`, `jmap`, `managesieve`, `deliver`, `sieve`, `rspamd`, and the drivers
  `store-sqlite`, `store-postgres`, `blob-fs`, `blob-pack`, `blob-s3`, `search-fts5`, `search-postgres`, `notify`.

## Tests

```sh
node --test 'packages/store/test/**/*.test.ts'
PROPERTY_RUNS=200 node --test packages/store/test/memory-model.test.ts
```

On the 100% coverage list. The conformance kit in `conformance/store/` (`contractTests`, `runStoreModel`,
`backupTests`, `upgradeTests`, `storeCrashTest`, `blobStoreConformance`, `notifierConformance`, `groupwareTests`)
runs against every driver.

## Limits and gaps

- `quota()` reports usage with `limit: null`; limits are the directory's (`@haraka/auth`).
- `myRights` returns the owner's rights; ACLs are stored but not checked.
- QRESYNC `seqMatch` is ignored.
- Mail tombstones are never trimmed: nothing calls `trimTombstones` on a schedule yet.
- Groupware: no automatic tombstone trimming; deleting a very large collection is one commit past the step budget.

Details: [docs/t2-store/STATUS.md](../../docs/t2-store/STATUS.md), [docs/d3-gwstore/STATUS.md](../../docs/d3-gwstore/STATUS.md),
[docs/d3-gwstore/DECISIONS.md](../../docs/d3-gwstore/DECISIONS.md).
