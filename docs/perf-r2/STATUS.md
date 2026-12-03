# perf-r2 Status

## Completed

1. **Re-profiled `main` (`8eaabc8e`)** with V8 `--cpu-prof` across `sqlite-bench`, `outbound`, `mailbox` (`--direct-local`, `search=fts5`, `nodes=0`/`2`, `fsync=false`/`true`), `imap/perf`, and subsystem micro-benchmarks.
2. **`@haraka/store-sqlite` RPC & codec (`src/{rpc,codec}.ts`):**
   - Single-allocation `encodeFrame()` (1.66× faster on 4 KB binary frames).
   - Offset-cursor `FrameReader.push()` (1.58× faster on coalesced bursts).
   - Copy-on-write `tag()`, primitive-skip `untag()`, offset-based `LineReader.push()`, single-shard `connFor()` bypass.
   - `codec.ts` verified at **100.00%** lines / branches / functions.
3. **`@haraka/queue` FS queue (`src/{fs-store,qfile}.ts`):**
   - Reused directory `FileHandle` across `#syncDir()` group commits (cleanly closed in `close()`).
   - Single-write combined header+body flush for small messages; fast `handle.read()` path in `body()` for small messages (**2.26× wall / 3.18× CPU**).
   - Template-literal `formatNative()` (**2.16×**), single-allocation `encodeHeader()`, direct array build in `encodeNative()` (**1.32×**).
4. **`@haraka/haraka` SMTP `MessageBody` & `Headers` (`src/smtp/{body,headers}.ts`):**
   - Byte-level `Buffer` loop in `transform()` (**2.97× wall / 2.79× CPU** on `dotStuffed`), fast path for raw single-chunk `bytes()` (**1.68×**).
   - Index/charCode scanning in `Headers.parse()`, `unfold()`, and `render()` (**1.63× wall / 1.28× CPU**).
5. **`@haraka/imap` parser & session FETCH (`src/{parser/{index,reader},session/{fetch,session}}.ts`):**
   - Direct `Buffer.toString('latin1', start, end)` via `Reader.sliceLatin1()` (**1.29×** on 5-command parse mix); `parser/**` verified at **100.00%** L/B/F.
   - Precomputed `planFetch()` + synchronous `fetchMetaResponse()` + zero-copy `#flags()` for metadata-only FETCH (**2.67× wall / 2.10× CPU** on 10k messages).
6. **`@haraka/groupware` iCalendar / vCard codec (`src/codec/{lines,icalendar,vcard}.ts`):**
   - Zero-copy `unfoldBytes()` fast scan, whole-document control-char pre-scan, short-line `foldLine()` fast path, shared `TextEncoder`, 0/1-param `jcalParams()` fast path, hoisted `VCARD_TIME_RE` (**1.31×–1.72× wall / 1.42×–1.75× CPU**).
   - Verified at **100.00%** L/B/F.
7. **`perf-ingest` follow-ups:**
   - Documented `direct_local` (`false`) in `packages/kernel/haraka/README.md` `deliver.ini` table row.
   - Added `--direct-local` CLI integration test in `test/bench/mailbox.test.ts`.

## Verification Commands

```bash
npm run ci
node bench/mailbox/run.ts --accounts 4 --conns 16 --size 4096 --duration 5 --procs 1 --nodes 2 --store-processes 1 --search fts5 --direct-local --queue-fsync false --store-fsync false
node bench/outbound/run.ts --only v4 --queue fs-nofsync --messages 2000 --size 4096 --concurrency 10
node conformance/store/sqlite-bench.ts --calls 3000 --concurrency 1,8,32 --accounts 1,4 --seconds 2 --group-commit-ms 2 --fullfsync
node conformance/imap/perf.ts --messages 10000 --store sqlite --search fts5 --repeat 3 --idle-sessions 20 --selected-sessions 5
```

## Gaps / Follow-ups

- None within `perf-r2` ownership. Remaining hot spots visible in `mailbox` profiles (e.g. `auth` directory `cachedAll`, `legacy` `config-memo`, `sqlite` `toMessage` in `tables.ts`) sit outside `perf-r2`'s exclusive file list.
