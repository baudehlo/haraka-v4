# perf-r2 Decisions

## D1. Single-allocation binary framing & offset-based FrameReader (`@haraka/store-sqlite`)

- **Decision:** Allocate one `Buffer.allocUnsafe(8 + jsonLen + binLen)` in `encodeFrame()` and write header + binary payload directly into it; walk coalesced chunks in `FrameReader.push()` with an integer cursor instead of allocating a `subarray()` on every frame; short-circuit `connFor()` when `sockets.length === 1`; skip copying unmodified arrays/objects in `codec.ts` `tag()` and skip primitive elements in `untag()`.
- **Why:** V8 CPU profiles of `bench/mailbox` (`nodes=0`/`nodes=2`, `search=fts5`) showed `rpc.ts` (`FrameReader.push`, `encodeFrame`, `shardOf`) and `codec.ts` (`encode`/`decode`/`tag`/`untag`) accounted for ~12% of worker CPU.
- **Alternative:** Replacing the JSON wire codec with `v8.serialize` was benchmarked and rejected for small RPCs (`status`, `append`): `v8.serialize` was 1.6×–1.7× slower than JSON on small payloads (only winning on large `Uint32Array` payloads) and would change the wire protocol.
- **How to change:** `encodeFrame`, `FrameReader`, and `codec.ts` are self-contained inside `packages/storage/store-sqlite/src/{rpc,codec}.ts`.

## D2. Single-pass buffer I/O & cached directory handle for fsync (`@haraka/queue`)

- **Decision:** Keep the existing `fsync` durability contract intact (`out.sync()` + directory `sync()` before `enqueue`/`complete`/`defer` resolve). Reuse an open directory `FileHandle` across `#syncDir()` group commits (closed in `close()`, reopened on error). Precompute `dirPrefix`, combine header + body chunks for small messages into a single `write()`, read small bodies (`<= 64 KiB`) in one `handle.read()` instead of `Readable.toWeb(handle.createReadStream(...))`, and simplify `qfile.ts` `formatNative()`/`encodeHeader()`.
- **Why:** Outbound V8 profile showed `FsQueueStore.enqueue`, `#syncDir`, `body`, `formatNative`, and `encodeHeader` were ~27% of outbound CPU. Avoiding `Readable.toWeb` on small messages cut `FsQueueStore.body` CPU by 3.18× and boosted `outbound --queue fs-nofsync` by +16.7% (−12.4% CPU/msg).
- **Alternative:** In-memory body caching on `Entry` was avoided to keep RSS bounded and preserve crash/rename consistency.
- **How to change:** Contained in `packages/storage/queue/src/{fs-store,qfile}.ts`.

## D3. Byte-level `MessageBody` transform and index-scan `Headers.parse` (`@haraka/haraka`)

- **Decision:** Replace per-character `latin1` string concatenation in `body.ts` `transform()` with a single `Buffer.allocUnsafe(len * 2 + 1)` byte loop and pre-allocated ending-dot buffers; add a fast path in `bytes()` for unedited single-chunk bodies; replace regex splitting and `replace` chains in `headers.ts` `Headers.parse()`/`unfold()`/`render()` with `indexOf` and `charCodeAt` scans.
- **Why:** `transform()` was doing per-byte JS string concatenation (`out += ch`) on every outbound/dot-stuffed stream; switching to a byte buffer delivered a 2.97× speedup (2.79× CPU) on dot-stuffed streaming and 1.63× on header parse/render.
- **Alternative:** Keeping `transform()` string-based was simple but showed up directly in micro-profiles and scales poorly with message size.
- **How to change:** Contained in `packages/kernel/haraka/src/smtp/{body,headers}.ts`.

## D4. Synchronous metadata-only IMAP FETCH path & direct latin1 slicing (`@haraka/imap`)

- **Decision:** Add `planFetch()` and `fetchMetaResponse()` in `session/fetch.ts` so metadata-only `FETCH` loops (`FLAGS`, `UID`, `MODSEQ`, `ENVELOPE`, `BODYSTRUCTURE`, etc.) run synchronously without allocating a Promise, cloning `opts`, re-scanning `items.some(...)`, or copying `m.flags` per message. In `parser/reader.ts` and `parser/index.ts`, add `Reader.sliceLatin1()` to decode directly from the `Buffer` without creating intermediate `subarray()` + `Buffer.from()` wrappers.
- **Why:** A 100k-message `FETCH 1:* (FLAGS)` previously allocated 100k Promises, 100k option objects, 100k flag-array copies, and 200k `items.some()` scans. `fetchMetaResponse` is 2.67× faster (2.10× CPU) on 10k messages and `parser` is 1.29× faster while keeping `packages/protocols/imap/src/parser/**` at 100.00% L/B/F coverage.
- **Alternative:** Rewriting `fetchResponse` to return `FetchResponseItem[] | Promise<FetchResponseItem[]>` would change its public signature; adding `fetchMetaResponse` preserves full API compatibility.
- **How to change:** Contained in `packages/protocols/imap/src/{parser/{index,reader},session/{fetch,session}}.ts`.

## D5. Zero-copy unfold scan, single-pass control validation & cached encoders (`@haraka/groupware`)

- **Decision:** Fast-scan `unfoldBytes()` to return the original slice when no line folds exist; check control characters once across the unfolded document in `contentLines()`; avoid `TextEncoder` allocation in `foldLine()` for short lines (`<= 75` UTF-8 bytes) and reuse module-level `TextEncoder` in `serializeICalendar()`/`serializeVCard()`; add 0- and 1-param fast paths in `jcalParams()` and hoist `VCARD_TIME_RE`.
- **Why:** Eliminates per-line `TextEncoder.encode()` allocations, per-document buffer copies on unfolded inputs, and per-call `RegExp` construction in vCard parsing, yielding 1.31×–1.72× wall (1.42×–1.75× CPU) speedups while keeping 100.00% L/B/F coverage across `packages/storage/groupware/src/**`.
- **Alternative:** A custom streaming UTF-8 byte parser for iCalendar/vCard would add complexity without proportional gain.
- **How to change:** Contained in `packages/storage/groupware/src/codec/{lines,icalendar,vcard}.ts`.

## D6. Skipped speculative `search-fts5` change

- **Decision:** Did not keep a speculative shard-lookup cache in `packages/storage/search-fts5/src/process.ts` because single-shard runs already bypass `searchShardOf()` and profiling showed `process.ts` overhead is dominated by Node IPC serialization (`writeChannelMessage`), not shard hashing.
- **Why:** Only keep optimizations backed by profiling data and measurable wins.
