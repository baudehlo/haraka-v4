# IMAP performance on a 100k-message mailbox (08 §10 M4)

Measured 2026-11-28 on branch `s-imap-perf`, against the IMAP code at `e5787d4`. None of the store, store-sqlite or
`packages/protocols/imap/src` changes proposed below are in these numbers.

## Result

| Budget (08 §10 M4, proposed) | store-sqlite + blob-fs | in-memory store |
| --- | --- | --- |
| `SELECT` ≤ 50 ms | **miss**: 327–454 ms rev1, 147–166 ms rev2 | rev1 **miss** 84 ms; rev2 pass 11–13 ms |
| `UID FETCH 1:* (FLAGS)`: no event-loop block > 5 ms | **miss**: worst block 31–87 ms | **miss**: the whole command is one 140–300 ms block |
| header `SEARCH` ≤ 200 ms | **miss**: 1.4–5.2 s wall, 1.7–1.9 s CPU | pass: 99–140 ms, but each search is one block |
| RSS ≤ 20 KB per idle authenticated session | pass: 9.7–12.5 KB RSS, 18.3–18.5 KB heap | pass: 10.3 KB RSS (44 KB in one noisy run), 18.0 KB heap |
| bounded per selected view | 400 KB per 100k view (the UID array); **2.65 MB** while rev1 `\Recent` is unclaimed | same |

`SELECT` here is a rev1 client: it includes the `[UNSEEN n]` lookup. "rev2" ran `ENABLE IMAP4rev2` first, so that lookup is skipped.

## Setup

- `conformance/imap/perf.ts` puts the store, `createImapHandler` and a wire listener on 127.0.0.1 into one process.
  `conformance/imap/perf-client.ts` runs `RawImap` (`conformance/clients/imap-raw.ts`) in a forked child, so client
  parsing stays out of the server's event-loop numbers and client buffers stay out of its RSS.
- Mailbox: deterministic messages written through `AccountStore`. The blobs are written 128 at a time with
  `blobWriter()`, then one `append()` per 500 messages. Each message has one of 400 senders, a subject of 3–7 words from
  a 63-word list (30% `Re:`), dates rising over five years, and `Message-ID: <i.perf@example.test>`. 20% are
  multipart/alternative. Sizes are 1–20 KB, `1024 · 20^(r²)` for a uniform r: the median is about 2 KB (from the formula) and the measured mean is 4.6 KB. Flags: 80% `\Seen`, 5% `\Flagged`,
  2% `$Forwarded`. Total 460 MB of messages.
- On disk (sqlite): 1.5 GB in total. The `idx` column averages 8.2 KB per message, 1.8× the message itself; the decoded
  body text is about two thirds of it.
- Build time: store-sqlite + blob-fs 154 msg/s (blob-fs fsyncs each file and its shard directory; the machine was
  loaded). In-memory 4,500–8,500 msg/s.
- Each command runs `--repeat` times (5 here) on its own connection. The median is reported, plus:
  - **wall** ms: client side, from writing the command to reading the tagged reply;
  - **CPU** ms: the server process's `process.cpuUsage()` over the command. It is the number least affected by the
    load from other agents;
  - **block** ms: the larger of `monitorEventLoopDelay({ resolution: 1 }).max` and the longest gap of a 1 ms
    `setInterval` sampler (minus its period), worst run;
  - `storeMs`: the wall time of each `AccountStore` call made during the command, from a `Proxy` around the store.
- `--profile dir` adds one untimed run per command under the inspector CPU profiler. It writes `<store>-<name>.cpuprofile`
  and reports the top self-time functions plus the longest run of samples with no idle sample in between (an upper bound
  on the longest block).
- Memory comes from `process.memoryUsage()` after three `gc()` calls. The difference is divided by the number of
  sessions:
  - EXAMINE before any SELECT (`--selected-sessions` sessions);
  - idle authenticated sessions (`--idle-sessions`, LOGIN only);
  - the same idle sessions after `EXAMINE INBOX`, then after `UID FETCH 1:* (FLAGS)`.

  RSS on macOS rises in allocator-sized steps and seldom falls, so heap + external is the stable figure. RSS is only
  meaningful over many sessions (1000 here).

## Machine

Apple M4 Pro, 12 cores, 24 GiB, macOS 27.2 (darwin 27.2.0), Node v24.22.1. The machine was shared with 7+ other agents
(load average 40–55 during the runs; it peaked at 80). Wall times are inflated, sometimes 2× CPU time. A block can also
be time the process spent descheduled, so the block budgets are judged on the median run.

## Commands

wall / CPU / worst block, all in ms, median of 5 runs. Load average at the start of each run: sqlite 43.9 and 51.3,
memory 53.8 and 45.5.

| Command | sqlite run 1 | sqlite run 2 | memory run 1 | memory run 2 |
| --- | --- | --- | --- | --- |
| `SELECT INBOX` (select) | 327 / 348 / 996 | 454 / 413 / 363 | 85 / 84 / 99 | 84 / 85 / 91 |
| `SELECT INBOX` (select-rev2) | 147 / 149 / 153 | 166 / 154 / 208 | 13 / 13 / 14 | 11 / 11 / 10 |
| `EXAMINE INBOX` (examine) | 314 / 334 / 112 | 468 / 424 / 1431 | 98 / 92 / 99 | 85 / 84 / 98 |
| `STATUS INBOX (MESSAGES UNSEEN UIDNEXT)` (status) | 111 / 111 / 113 | 124 / 119 / 124 | 12 / 10 / 14 | 8 / 8 / 8 |
| `UID FETCH 1:* (FLAGS)` (fetch-flags) | 342 / 388 / 31 | 1018 / 607 / 87 | 278 / 186 / 298 | 177 / 150 / 152 |
| `UID SEARCH SUBJECT quarterly` (search-subject) | 1413 / 1481 / 42 | 4024 / 1872 / 231 | 277 / 233 / 347 | 99 / 102 / 106 |
| `UID SEARCH FROM Okafor` (search-from) | 2073 / 1754 / 125 | 5184 / 1754 / 417 | 140 / 127 / 168 | 107 / 107 / 156 |
| `UID SEARCH HEADER Message-ID <50000.perf@example.test>` (search-message-id) | 2375 / 1717 / 208 | 4487 / 1910 / 252 | 130 / 126 / 193 | 130 / 128 / 131 |
| `UID SEARCH UNSEEN` (search-unseen) | 252 / 238 / 17 | 377 / 267 / 79 | 134 / 109 / 156 | 68 / 67 / 79 |

## Where the time goes (store-sqlite)

Profiles and direct `node:sqlite` timings on the same 100k file. Each item has a proposed patch; all were reported to
s-imap.

1. **Header SEARCH (1.7–1.9 s CPU).** `StoreEngine.queryPage` → `SqliteTables.scan(…, withIndex = true)` →
   `toMessage` runs `JSON.parse` over the whole `idx` of every row (8.2 KB on average). That is 1.4–1.8 s of `toMessage`
   self time, plus ~0.4 s of `StatementSync.all`. A 500-row page takes 8–40 ms, so a search has about 200 blocks over
   5 ms. Alternatives measured on the same file:

   | Read path for `FROM Okafor` (5,058 hits) / one `Message-ID` | whole mailbox |
   | --- | --- |
   | SQL only, `instr(lower(idx), ?)` over the full `idx` | 1,267 ms |
   | SQL only, `instr(lower(json_extract(idx, '$.text.headers')), ?)` | 975 ms |
   | a narrow headers-JSON column, `instr(lower(h), ?)` | 45–48 ms |
   | the same column: read 500 rows + `JSON.parse` | 0.7 ms per page, ~140 ms total |
   | FTS5 `tokenize='trigram'` over the headers column (node:sqlite ships FTS5) | 0.4–2.8 ms |

   Proposal: schema v2 adds a narrow headers column (or a `message_text` table) written at insert. `queryPage` then
   prefilters `header`/`text` keys in SQL with `instr(lower(col), ?)` when the needle is ASCII (SQLite's `lower()`
   folds ASCII only), and `matchesQuery` verifies the candidates. Later, an FTS5 trigram `SearchIndex` (08 §6.3).
2. **SELECT / STATUS.** `SqliteTables.counts`: the aggregate takes 49 ms (the plan walks `message_modseq` and then
   reads each 8 KB row) and the keyword `DISTINCT json_each(flags)` takes 55 ms. `uids()` takes 25 ms (row objects and
   BigInts; with `setReturnArrays(true)` and no `setReadBigInts` it takes 10 ms). On a copy of the message table
   without `idx`, the aggregate takes 6 ms and the keyword query 16 ms. A rev1 SELECT also runs
   `ImapSession.#firstUnseen`, a `\Seen` flag search over 200 pages of `toMessage` (190–270 ms), while
   `SELECT min(uid) … WHERE seen = 0` takes 0.0 ms. Proposals:
   - move `idx` to its own table, so scans of the message table read small rows;
   - add `firstUnseen` to `MailboxStatus`, as `min(CASE WHEN seen = 0 THEN uid END)` in the counts query;
   - keep keywords as per-mailbox state;
   - read `uids` without BigInts.
3. **`UID FETCH 1:* (FLAGS)`.** 340–1,000 ms wall; the worst block is 31–87 ms. `engineDriver.meta` →
   `engine.members` → `tables.uids()` loads all 100k UIDs in one step (~25 ms). `ImapSession.#fetch` then builds
   `resolveSet`, `new Set(uids)` and `sortedUidSet` over 100k in one turn (50–90 ms of `#fetch` self time over the whole
   command). Proposal: `meta` pages with range scans (`uid > after LIMIT n`, intersected with the set page by page), and
   `#fetch` walks ranges instead of a 100k `Set`.

In-memory store (the test and reference driver):

- `createMemoryDriver` runs each engine call as `async (fn) => fn()`. It never yields to the macrotask queue, so a whole
  FETCH or SEARCH is one block (100–300 ms). Proposal: run each page in `setImmediate`.
- `MemoryTables.scan` iterates the Map from the start on every page, which is O(n²/page). It is 40–60 ms of a 100 ms
  search. Proposal: binary-search a UID array.
- The rev1 `[UNSEEN]` lookup takes 73 ms of the 84 ms SELECT.

## Memory

| Per session | heap | external | RSS |
| --- | --- | --- | --- |
| idle authenticated (1000 sessions; four runs) | 17.9–18.5 KB | 0 | 9.7–12.5 KB (one memory run: 44 KB) |
| + `EXAMINE` of the 100k mailbox (10 sessions) | ~0–8 KB | 400 KB | noise |
| `EXAMINE` before any session selected it (10 sessions) | **2.65 MB** | 400 KB | noise |

- Idle heap, measured on its own (2000 each): an `AccountStore` from `store.open()` 4.8–5.1 KB (about 80 closures, one
  set per session), `ImapEngine` 6.7 KB, one server-side socket about 1 KB. `ImapSession` and the wire connection make
  up the rest, about 5 KB. One shared `AccountStore` per account per process would save about 5 KB per session.
- A view holds `uids` as a `Uint32Array` (4 bytes per message). The first run counted `arrayBuffers` twice (they are
  part of `external`); fixed since.
- rev1 `\Recent`: `View.recent` is a `Set` of every UID that `ImapShared.claimRecent` returned. Until some session
  SELECTs the mailbox after a restart, every EXAMINE or SELECT session holds a 100k-entry Set (2.65 MB). Proposal: the
  claimed UIDs are always the tail above a threshold, so the view can keep `recentAbove: Uid` plus the UIDs it claimed
  as they arrived.
- `View.reported` (UID → MODSEQ) is cleared at every `#flush`. During `FETCH 1:* (FLAGS)` it still holds 100k BigInt
  entries per fetching session (an estimate, about 5 MB; not measured on its own). Proposal: record only the UIDs in
  `view.changed`.

## Re-run

```sh
npm ci
# 100k, store-sqlite + blob-fs; keep the 1.5 GB mailbox to re-run without the ~11 min build
node conformance/imap/perf.ts --messages 100000 --store sqlite --data /tmp/haraka-imap-perf-100k --keep \
  --repeat 5 --idle-sessions 1000 --selected-sessions 10 --profile /tmp/haraka-imap-perf-prof > sqlite-100k.json
# a second run with the same --data and --messages reuses the mailbox ("build": { "reused": true })
node conformance/imap/perf.ts --messages 100000 --store memory --repeat 5 --idle-sessions 1000 \
  --selected-sessions 10 > memory-100k.json      # ~2 GB of RAM
rm -rf /tmp/haraka-imap-perf-100k
# CI-sized: 1000 and 300 messages, generous bounds, port 0
node --test packages/protocols/imap/test/perf-smoke.test.ts
```

The default port is 23400, and the next free one is used up to 23499. The report's `budgets` list each M4 budget with
`pass`.

## Sources

Only this repository's code, the Node.js documentation (`perf_hooks`, `inspector`, `node:sqlite`) and the SQLite
documentation (FTS5, `json_extract`, `EXPLAIN QUERY PLAN`). No other IMAP server's code was read.

## With the FTS5 SearchIndex (2026-11-29 morning)

`node conformance/imap/perf.ts --messages 100000 --store sqlite --search fts5 --repeat 3` after the store-sqlite v2
work and with `@haraka/search-fts5` in its own process (store.ini `[main] search=fts5`, the default). The index caught
up 774 ms after the build. Load average 24.8 16.6 11.0. Raw report: [perf-100k-fts5.json](perf-100k-fts5.json).

| command | wall ms (median) | CPU ms | longest block ms (worst run) |
| --- | --- | --- | --- |
| SELECT (rev1, [UNSEEN] from `firstUnseen`) | 13.0 | 13.1 | 9.0 |
| SELECT (rev2) | 12.8 | 12.9 | 7.2 |
| STATUS | 8.1 | 8.4 | 7.4 |
| `UID FETCH 1:* (FLAGS)` | 209 | 273 | 17.4 (median of runs 3.1) |
| SEARCH SUBJECT | 42.7 | 23.3 | 15.1 |
| SEARCH FROM | 24.5 | 20.0 | 15.3 |
| SEARCH HEADER Message-ID | 9.9 | 8.6 | 9.1 |
| SEARCH BODY (one match) | 16.4 | 15.9 | 12.5 |
| SEARCH TEXT (one match) | 16.5 | 16.2 | 13.3 |
| SEARCH BODY (common word) | 204 | 61.7 | 36.5 |

Every M4 budget passes, BODY/TEXT included (≤ 200 ms). The block maxima over 5 ms are single store steps under load;
the FETCH median run stays at 3.1 ms.
