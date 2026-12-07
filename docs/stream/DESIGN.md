# Streaming message bodies: design

Status: reviewed 2026-12-04. Matt narrowed the scope: no live readers and no spool as the queue file; the spool is v3's, encrypted. What was built is in DECISIONS.md (ST1–ST6 on the first branch; ST7–ST9, item 6 below, on the `t-stream` branch). The rest of this file is the proposal as reviewed.

## Requirements

- Bounded RAM per message, whatever its size (Email It In: unlimited attachments, 4 GB host shared with its API).
- Plaintext bodies touch disk only when the message is stored anyway (FS queue, mailbox store).
- A plugin that hands the message elsewhere (EII: HTTP API) gets it as a stream while it arrives: socket → consumer →
  destination, with backpressure. The end-of-DATA reply waits for the consumer's verdict.
- Readers that need the complete body after end of DATA keep working (data_post scanners, legacy `get_data`).
- No regression of the p-perf numbers (docs/p-perf/RESULTS.md, COMPARISON.md); v4 stays ≥ v3.

## How a body flows today

| step | code | memory |
| --- | --- | --- |
| DATA/BDAT bytes | engine `#emit`/`#bdat` (`smtp/server-engine.ts:686,833`) → `data` events; `max_message_bytes` stops the events and sets `tooLarge` | – |
| events → session | wire `#pump` (`socket-driver.ts:423`) delivers one event at a time; a pending `onEvent` promise queues later events in `#events` **without pausing the socket** | unbounded if a handler waits |
| session | `#data` (`session.ts:667`): `BodyBudget.take`, then `MessageBody.push`; budget full → 452 4.3.1 at end of data (sec-input D8) | 512 MB per process |
| `MessageBody` | `smtp/body.ts`: every chunk kept; header block parsed at the blank line; header edits are an overlay rendered on read; `stream()` = independent readers | whole message |
| end of data | `finishBody` → `max_received`, sender check, `Received` + A-R prepended, `data_post`, `queue`/`queue_outbound` | |
| queue | `defaultEnqueue` → `FsQueueStore.enqueue` (`fs-store.ts:1014`) streams `body.stream()` into one file per destination group (4-byte length, JSON item, message), fsync, rename | streaming |
| delivery | outbound reads the queue file as a stream; **deliver** (`deliver/src/service.ts:394`) and the at-DATA refusal check (`session.ts:623`) read the whole message into RAM; the LMTP server (`deliver/src/lmtp.ts:149`) buffers up to 50 MB | whole message |

v3 never streamed live either: haraka-message-stream's `pipe()` waits for `_write_complete` (end of data) and then reads
RAM or the spool file; `queue/smtp_proxy` sends DATA bytes at `hook_queue`; EII pipes `message_stream` at
`hook_data_post`. A live consumer is new behaviour, so it is opt-in.

Also found:

- No blank line in the first 1 MiB: `end()` parses the whole message as the header block (`body.ts:102`), a memory
  bomb for a large headerless message. v3 kept the lines that look like headers and inserted the blank line.
- The SMTP engine and wire driver already define the `pause-reading`/`resume-reading` action "for DATA spool
  backpressure" (`wire/src/engine.ts:22`); nothing emits it.

## Shared design (both options)

### Readers

`MessageBody` keeps a list of chunks and a cursor per reader. A chunk is dropped from RAM once every reader has passed it
and it is not retained (below).

- **Live reader** (new): `txn.body.live(opts)` → `ReadableStream`, valid from the `data` hook (before 354) until the first
  body byte arrives. It yields bytes as they arrive and ends at end of data. Legacy: `message_stream.pipe(dest, { live:
  true })`; a plain `pipe()` keeps v3 timing (starts at end of data, from the retained copy).
- **After-the-fact reader**: `stream()`, `bytes()`, `mime()`, legacy `pipe`/`get_data` after end of data, the queue. Each
  reads the retained copy.

### Backpressure

The session submits `pause-reading` to the SMTP engine (passed through as the existing wire action) when any live reader
is more than `W` (256 KiB) behind, or when retaining the next chunk would exceed `max_message_memory`, and `resume-reading`
below `W/2`. Chunks already parsed from the current socket read still arrive, so the overshoot is at most one read. A consumer
stalled longer than `idle_timeout` ends the session (live readers aborted).

### Headers

The header block is held until the blank line (≤ 1 MiB; past that, v3's rule: lines that look like headers, then a
blank line is inserted). At the blank line the session prepends `Received` and the connection-level
`Authentication-Results` (both depend only on session and envelope; today they are added at end of data). Live readers
then get the rendered block, and body bytes follow. Header edits made later (DKIM/ARC results, spam headers, milter)
reach after-the-fact readers and the queue; a live reader that wants the final header list reads `txn.headers` at its
verdict. Live readers may ask for `skipHeaders` and frame headers themselves.

### Verdict and abort

Bytes flowing to a live consumer are not yet accepted. The consumer's plugin answers in `data_post` or `queue`; the
reply to the end of DATA waits for those hooks as today. A refusal anywhere (`max_received`, sender check, `data_post`,
`max_message_bytes`, disconnect, RSET, plugin crash) aborts every live stream with an error; a consumer must discard the
message on error. EII: start the POST in `data`, send `headersDecoded` in the JSON line (the header block is complete
before the body), and reply in `queue` from the API's answer.

### BDAT and size

BDAT chunks are `data` events like DATA lines; a paused socket delays the per-chunk 250 (RFC 3030 §2 sends it once the
chunk is read). `max_message_bytes` and MAIL `SIZE=` work as today; when the engine sets `tooLarge`, live streams are
aborted at once, not at the end.

### What is retained

The complete body is retained when a reader may need it after end of data: no live reader is attached, or the plan has a
`data_post`/`queue`/`queue_outbound` hook that reads bodies (native plugins declaring `needs: ['body']`, every legacy
plugin, the core queue). Otherwise only the windows are in RAM. Retained bytes up to `spool_after` (smtp.ini, default
1 MiB, EII's v3 value) stay in RAM, counted in `BodyBudget`. Above that, or when the budget is full:

- **queue-bound** transactions (no `queue`/`queue_outbound` plugin; the core stores the message): plaintext spool in the
  queue directory, written at the queue file's body offset (a sparse 64 KiB reserve in front). `FsQueueStore.enqueue`
  adopts it: writes the item header and the rendered header block into the reserve (the JSON padded with spaces),
  fsyncs (queue.ini `fsync`), renames. One write of the body, no copy at the 250. A second destination group, a header
  that does not fit the reserve, or another store: copied from the stream as today. Temp names are the store's own, so
  its start-up sweep removes spools of dead processes. Mail rejected after spooling is unlinked; its blocks are not
  wiped.
- **otherwise**: the two options below.

### BodyBudget

Becomes the cap on body bytes in RAM per process: retained RAM copies plus live windows. It no longer answers 452 for
queue-bound mail (that spills). `max_message_memory` keeps its name and default.

## Option 1 (recommended): encrypted spill

Retained bytes beyond `spool_after` go to an anonymous file: created in `spool_dir` (smtp.ini, default the OS temp
dir), unlinked at once, used by descriptor only. Frames of 64 KiB, AES-256-GCM, a random key per transaction held in
memory only, the frame index as nonce; a reader decrypts the frames it needs and checks each tag. A crash leaves freed
ciphertext and no file. Spill I/O failure (ENOSPC): 452 4.3.1 at end of data.

Cost here (Node 24.22, M4 Pro): 0.38 ms per MB to encrypt, 0.30 per MB per reader to decrypt, beside 0.84 ms per MB to
receive. Only for messages above `spool_after` with an after-the-fact reader that are not queue-bound.

## Option 2: no spill, refuse

Retained bytes live in RAM only, bounded by the process budget (`max_message_memory`); `spool_after` only applies to
queue-bound mail. When the budget cannot take the next chunk, the session stops retaining, keeps the live streams going,
and answers 452 4.3.1 at end of data (as sec-input D8 today). No file outside the queue directory, ever. An
after-the-fact reader of a large message must become a live reader, or the message is refused.

## Recommendation

Option 1. Correctness does not depend on guessing the readers: if retention is chosen wrongly, Option 1 costs disk I/O,
Option 2 refuses mail. EII's own plugin list has after-the-fact readers (haraka-plugin-arc and dkim at data_post, the
legacy `emailitin` itself until it moves to a live pipe), so Option 2 would refuse its large mail. The encryption cost
lands only where v3 wrote plaintext.

## Legacy compatibility

| v3 | v4 |
| --- | --- |
| `connection.ini [main] spool_after` | `smtp.ini [main] spool_after` (bytes, default 1 MiB; v3's `-1` "never" is refused: bounded RAM is the point); connection.ini stays unread (PORT-V4 gap 7) |
| `spool_dir` (default /tmp) | `smtp.ini [main] spool_dir` for the encrypted spill; queue-bound spools always use the queue directory |
| `message_stream.pipe` | v3 timing by default; `{ live: true }` starts at once |
| `message_stream.get_data` | the retained copy, buffered (as v3) |

## Worker processes

Each worker has its own budget and spools; the queue spool is created by the worker's own `FsQueueStore` and adopted by
it. Encrypted spills are anonymous files, so nothing needs sweeping.

## Out of scope (ask before fixing)

- ~~deliver reads the whole message into RAM (`deliver/src/service.ts:394`), and so does the at-DATA refusal check
  (`session.ts:623`): large local deliveries are not flat.~~ Built on `t-stream` (ST7, ST8).
- ~~The LMTP server buffers up to 50 MB per message (`deliver/src/lmtp.ts:149`).~~ Built on `t-stream` (ST9).

## Files that change

| file | change |
| --- | --- |
| `packages/kernel/core/src/message.ts` | `MessageBody.live()`, doc of retention |
| `packages/kernel/haraka/src/smtp/body.ts` | reader cursors, windows, retention, spill (`spill.ts` for the frames), `BodyBudget` meaning, 1 MiB header rule |
| `packages/kernel/haraka/src/smtp/session.ts`, `state.ts` | pause/resume, body created before the `data` hook, trace headers at the blank line, abort, dispose at transaction end, 452 on spill failure |
| `packages/protocols/smtp/src/server.ts`, `server-engine.ts` | `pause-reading`/`resume-reading` inputs passed through |
| `packages/kernel/haraka/src/legacy/compat.ts` | `pipe({ live })` |
| `packages/kernel/haraka/src/config.ts`, `create-server.ts` | `spool_after`, `spool_dir` |
| `packages/storage/queue/src/{store,item,fs-store}.ts`, `haraka/src/queue-default.ts` | `spool()`, adoption in `enqueue` |
| READMEs (haraka, queue), `internals-v3-to-v4.md`, `v3-to-v4.md`, decisions | settings and behaviour |

## Tests

Each step test-first.

- body: for random messages and chunkings, every reader (live, after-the-fact, RAM, spilled, queue-spooled) yields the
  same bytes as today's RAM body for each `BodyStreamOptions` combination; windows and `BodyBudget.used` stay bounded
  while a reader stalls; dispose releases the budget and closes files; a tampered spill frame fails the read.
- session: a stalled live consumer pauses the socket (bytes read stay ≤ W + one read); live streams error on RSET,
  disconnect, `data_post` refusal and size overflow; the reply waits for the consumer's verdict; ENOSPC → 452.
- security (D8 kept): many concurrent large DATA with a small `max_message_memory`: `used ≤ max`, mail accepted (Option 1)
  or 452 (Option 2); no plaintext file outside the queue directory (scan `spool_dir` while a large message is spilled).
- queue: adoption keeps the inode (spool and queue file are the same file), bytes identical, fsync then rename; reserve
  overflow and several groups fall back to copying; spools of dead pids removed at open.
- legacy: `pipe` keeps v3 timing; `pipe({ live: true })`; `get_data` on a spilled body.

## Benchmarks (A/B against `main`, bench/README.md)

- `node bench/v4-run.ts`: every SMTP scenario (2 KB lockstep, pipelined, 1 msg, 100 KB, 5 MB), msg/s, CPU ms/msg, p99,
  peak RSS; 5m-c10 runs above `spool_after` (queue_drain plugin: not queue-bound, so the spill path).
- `bench/outbound/run.ts` (drain) and `bench/mailbox/run.ts` (queue-bound path), fsync on and off.
- New, recorded once: 100 MB × 10 sessions through a live consumer to a slow sink and through the FS queue: peak RSS
  flat, throughput; spill on and off.
