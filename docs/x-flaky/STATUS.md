# x-flaky status

Done: the 100% coverage gate no longer depends on random seeds or random ids, d4-dav R5, the store drain, and the
FS queue watch race (added by the parent).

## 1. Deterministic 100% gate

Method: coverage runs with a different fast-check seed each (`fc.configureGlobal({ seed })` from an `--import`
preload), every missed line, branch and function collected per run from the lcov report.

| Runs | Scope |
| --- | --- |
| 12 | groupware + store package tests |
| 40 | groupware package tests |
| 11 | full `npm run test:coverage` (every 100%-list package); one of them under the load of main's CI |
| 1 each | groupware tests without `codec-property`/`codec-oracle`; smtp tests without `property.test.ts` |

Missed in some runs only, or reached only by a property test, and now covered by an example test:

| Source | Branch | Test |
| --- | --- | --- |
| `store/src/search-indexer.ts:62` | the `expunge` change (missed in 3 of 23 runs: only reached when a background catch-up ran between append and expunge) | `search.test.ts` "removes an expunged message the index already holds" |
| `store/src/groupware/engine.ts:546` | the `-1` side of the hit sort (random ids: SQLite returns rows in storage order, memory tables already sorted) | `groupware-units.test.ts` "returns hits in id order whatever order the tables return rows in" |
| `store/src/groupware/steps.ts:65`, `service.ts:160` | async step resumed with a value; service with `ensureAccount` (covered only by other packages' tests) | `groupware-units.test.ts` |
| `groupware/src/codec/icalendar.ts:33` | bare `VALUE` parameter | `codec-examples.test.ts` |
| `groupware/src/codec/lines.ts` `encodeCaret` | newline and quote | `codec-examples.test.ts` |
| `groupware/src/codec/jscal-in.ts:489` | `TRANSP:OPAQUE` | `codec-examples.test.ts` |
| `groupware/src/codec/vcard.ts:336` | 3.0 `VALUE=date` / `date-time` names | `codec-examples.test.ts` |
| `groupware/src/codec/vtimezone.ts:112` | irregular transitions before a yearly tail | `codec-examples.test.ts` |

The groupware tests now reach 100% of `packages/storage/groupware/src` without the property and oracle tests. The reported
`jscontact-out.ts:354` and `jscontact-in.ts:196` were not missed in any run here; example tests on main already reach
them. IMAP property tests pin their seeds; SMTP reaches 100% without its property tests. No other 100%-list file
varied across the full runs.


## 2. d4-dav R5 (codec)

- Control characters other than HTAB anywhere in a content line: `GW_INVALID_DATA` / `syntax` (D: F2).
- A second UID in one component or one vCard: `GW_INVALID_DATA` / `uid` from `parseObject` (D: F3).
- d4-dav can now move CalDAVTester errors/8 and errorcondition/PUT/5 out of `conformance/dav/expected.json` (theirs).

## 3. Store drain

`storeService` drain closes the `StoreClient`, then the store processes (D: F5). Test:
`packages/kernel/haraka/test/store-service.test.ts` (no pipe handle left after drain). It also passes without the change:
since x-fixes X1 the store process ends client connections itself, so the change only removes that dependency.

## 4. FS queue: "a second store sees … through the directory watch" (parent's item)

Verdict: a real lost wake-up, bounded by the 30 s rescan, plus test timing.
- The store started its watch after the first scan, so a change between them was seen only by a rescan.
- On macOS `fs.watch` starts asynchronously (libuv FSEvents). Measured under load: 6 of 60 new watches missed a change
  made right after `watch()` returned, and 8 of 60 existing watches lost a change while the stream restarted.
- Fix (D: F4): watch first, then wait until the watch reports a rewritten probe file (at most 1 s, then warn and rely
  on rescans), then scan; watch events during the first scan cause one more scan. Refreshing those events instead
  raced the store's own recovery (seen as failures of two other fs-store tests under load).
- Test: polling bounds 3 s → 10 s (they end on success).
- Runs: `fs-store.test.ts` + `conformance.test.ts` 30/30 alongside main's CI and a full coverage run.
- Gap: a watch started later anywhere in the process (e.g. another store) still restarts the FSEvents stream; changes
  during the restart wait for the rescan (queue README).

## 5. Test count varies between identical runs (parent's item)

Cause: `--test-force-exit` (N9) exits each test file's process as soon as its tests end. On macOS pipe writes are
asynchronous, so report lines still queued for the runner are lost, and the file's last tests vanish from the count.
Exit codes still fail the run on a failing test; only the count and the report shrink.

| Groupware tests, 10 runs each | `ℹ tests` |
| --- | --- |
| with `--test-force-exit` (spec and tap) | 528–553, 7 of 20 runs short |
| without it | 553 every run |
| with it and `tools/coverage/blocking-stdio.ts` | 553 every run (20 of 20) |

`node -e "process.stdout.write('x'.repeat(4 MiB)); process.exit(0)" | wc -c` gives 65536–131072 bytes; with the preload,
all 4194304. Fix: `tools/coverage/run.ts` loads `blocking-stdio.ts` into every test process (`--import`); it makes
stdout and stderr block. Test: `test/tools/coverage.test.ts` "a test process that exits at once still delivers
everything it wrote to a pipe". `npm test` needs the same flag (requests.md R1).

Conditional registration: none found. Every Docker/Postgres/Valkey suite (store-postgres, auth directory-postgres,
ban redis-kv) registers always and starts its own container, so a missing dependency fails the run. The only dynamic
skip is fs-store's "root ignores permissions". Data-driven tests read committed fixtures. The one main CI log on disk
(`/tmp/haraka-v4-ci.log`, 10:38, 4597 tests) ran the Postgres suites; older main logs are not kept, so I cannot say
whether they ran in earlier runs. The test count on main also changes with every merge, so compare counts only for
the same commit.

## Also fixed

- `packages/kernel/haraka/test/cli.test.ts` supervisor test: it read the SIGHUP file once one reuseport worker had written
  (`11`), failed under load, and left its workers running; they held the runner's stdout and `npm run ci` hung. It now
  waits for both workers and stops the supervisor in `finally`.

## Seen, not mine

- `test/bench/smtp-budget.test.ts` "measures CPU per iteration against a budget" failed once under load.
- `conformance/smtp` mini server "answers a transaction like v3 …" failed once under load.

## Re-run

- Gate: `npm run test:coverage`.
- Seed sweep: preload `fc.configureGlobal({ seed: Number(process.env.XF_SEED) })` with `NODE_OPTIONS=--import=…`, then
  `node tools/coverage/run.ts --lcov <file> 'packages/storage/groupware/test/**/*.test.ts' 'packages/storage/store/test/**/*.test.ts'`
  per seed and compare the `BRDA`/`DA` zero lines.
- Queue under load: `node --test --test-force-exit packages/storage/queue/test/fs-store.test.ts` in a loop beside `npm run ci`.
