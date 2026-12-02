# COMPRESS=DEFLATE (RFC 4978)

## What

- `packages/protocols/wire/src/socket-driver.ts` performs the engine action `{ type: 'compress', algorithm: 'deflate' }`. The
  read side switches at once: socket bytes go through `zlib.createInflateRaw()` before `engine.push`. The write side
  switches once every earlier write has reached the socket (the tagged OK goes out uncompressed): output then goes
  through `zlib.createDeflateRaw()`, piped into the socket, and the engine gets the `compressed` transport event. Works
  over plain TCP, after STARTTLS and over implicit TLS (the zlib streams sit on whichever socket is current), with
  `corkPerTurn` on or off.
- Output order: writes, `write-stream` sources and barriers (STARTTLS, COMPRESS, close) now run strictly in engine order
  through one queue. Before, two `write-stream` actions in one batch ran concurrently and interleaved their chunks
  (`STREAM\r\nSTREAM\r\n` gave `BEFORE s1-s1-s2 s2 AFTER BEFORE AFTER`; IMAP `FETCH 1:* BODY[]` over several >64 KB
  bodies would have done the same), and writes queued behind a stream were dropped after a close. The COMPRESS
  barrier needs this order: a write queued behind a stream must still go out before the deflater starts.
- IMAP: `defaultSettings.compress` is `true` (08 §11.6). `imap.ini` already defaulted to `compress = true`.
  COMPRESS=DEFLATE is advertised in the authenticated state until compression is active; a second COMPRESS gets
  `NO [COMPRESSIONACTIVE]` (session code, unchanged).
- No interface changed (`EngineAction` and `TransportEvent` already had `compress`/`compressed`), so no
  `docs/wp0/changes.md` row.
- Sources: RFC 4978, RFC 1951, the Node `zlib` docs. Nothing else was read.

Tests:

- `packages/protocols/wire/test/compress.test.ts`, real sockets with `LineEngine` (`COMPRESS ON` replies `DEFLATE` then
  compresses; bare `COMPRESS` compresses then closes, which keeps the existing `driver.test.ts` COMPRESS line
  passing): both directions, a sync-flushed reply per turn, streams, a 200 kB reply in < 2 kB, a finished DEFLATE stream at
  close; `write-stream` and write backpressure behind the deflater (`drained` arrives); inflated input bounded
  (< 256 KiB) while the engine holds 1.4 MB of compressed lines, then all echoed after release; STARTTLS then COMPRESS,
  implicit TLS; a corrupt stream, a second COMPRESS and STARTTLS under compression close the connection with a log
  line carrying the connection id; engine order across streams and barriers. `packages/protocols/wire` with this file and
  `driver.test.ts`: 100% lines, 98.5% branches, 96.5% functions on `socket-driver.ts`; `proxy.ts` 100%.
- `packages/protocols/imap/test/compress.test.ts`, `startImap` over real sockets: a `ServerLeg` proxy between a plain `RawImap` and
  the server takes over the server leg (TLS, then raw DEFLATE), so the server sees a real TLS+DEFLATE client. Login
  advertises COMPRESS=DEFLATE; after COMPRESS, CAPABILITY drops it and a second COMPRESS is `NO
  [COMPRESSIONACTIVE]`; LOGOUT ends the DEFLATE stream cleanly; SELECT, APPEND and FETCH of two 1 MB bodies; IDLE gets
  `* n EXISTS` from a second session's APPEND within 1 s; STARTTLS (fixture cert, `loginRequiresTls`) then LOGIN,
  COMPRESS, APPEND, FETCH. IMAP STARTTLS works with `settings.starttls: true` and `tls.mode: 'starttls'`.

## Decisions

| Decision | Why | Alternative | To change |
| --- | --- | --- | --- |
| One `Z_SYNC_FLUSH` per event-loop turn that wrote (queued on `process.nextTick`). | RFC 4978 §4 needs every response flushed. One flush per turn covers all responses of the turn, and a stream chunk per turn, at about 5 bytes each. | Flush after every write: more flush markers, worse ratio on many small untagged responses. `Z_PARTIAL_FLUSH` is not in RFC 4978. | `#out` in `socket-driver.ts`. |
| zlib defaults: level 6, `windowBits` 15, `memLevel` 8. | Measured below: level 6 gives 5.8x on prose for 34 ms CPU/MB; level 1 gives 4.2x for 8 ms/MB. Mobile clients on slow links are the main users of COMPRESS. | Level 1 for CPU-bound servers. A smaller `windowBits`/`memLevel` saves deflate memory, but RSS per idle connection did not drop measurably (pages are touched lazily). | `zlib.createDeflateRaw(...)` in `#compress`; becomes an `imap.ini` key when someone needs it. The inflater must keep `windowBits` 15: the client chooses the window. |
| Inflate starts at the action; deflate starts after the flush. | The client sends compressed bytes only after it reads the OK, which leaves after the action (RFC 4978 §3). The server must not compress the OK. | — | — |
| Read bound: the inflater pauses with the socket (engine buffer over `readHighWaterMark`, write pressure, `pause-reading`); when the inflater's own input backs up, only the socket pauses. | A small compressed input can inflate to a lot of data, so inflate output is the bound; the inflater must keep running to drain its own input. | — | `#updateReading`, `#onData`. |
| Write pressure is measured on the deflater's input (`writableLength`); `drain` and the stall timer move to the deflater. | The deflater is piped into the socket, so socket backpressure pauses it and its input grows. | Sum deflater input and socket buffer. | `#writable`. |
| No cork while compressing. | Deflate output arrives asynchronously from the zlib thread pool, after the uncork tick. | — | `#send`. |
| An inflate error closes the connection (info log). A second `compress` or a `starttls` on a compressed connection closes it (warn). | RFC 4978 has no recovery from a broken stream; IMAP never allows STARTTLS after COMPRESS (authenticated vs. not-authenticated state). | — | `#perform`, `#compress`. |
| `close` ends the deflater (`Z_FINISH`), which ends the socket through the pipe. | The client sees a complete DEFLATE stream before EOF. | — | `#end`. |

## Numbers

Apple M-series laptop, Node 24, one run each.

| Measure | Value |
| --- | --- |
| FETCH of 1 MB plain-text body (random words, 76-column lines) | 1,048,775 B as 181,458 B on the wire: ratio 5.78 |
| FETCH of 1 MB base64 attachment (random bytes) | 1,076,319 B as 816,623 B: ratio 1.32 (base64's 6 bits per byte, nothing more) |
| IDLE `EXISTS` latency after another session's APPEND, compressed | 1–2 ms |
| Deflate CPU, 1 MB in 64 KB writes with a sync flush each, level 6 | prose 34 ms, attachment 27 ms |
| Same, level 1 | prose 8 ms (ratio 4.17), attachment 24 ms |
| Inflate CPU, 1 MB prose | 1.4 ms |
| RSS per idle compressed connection (deflater + inflater after one short response) | about 100 KiB |
| imaptest compliance (memory store, COMPRESS=DEFLATE advertised) | 74 groups, base 0/460 failed, only `uidbatches` failing: unchanged |

## Re-run

```sh
node --test packages/protocols/wire/test/compress.test.ts
node --test packages/protocols/imap/test/compress.test.ts   # prints ratio, time and CPU per FETCH, and the IDLE latency
```

The zlib CPU and memory numbers came from one-off scripts outside the repo: 10 runs of deflating each 1 MB input in 64
KB writes with `Z_SYNC_FLUSH` after each, timed with `process.cpuUsage()`; RSS over 2000 deflater+inflater pairs
under `--expose-gc`.
