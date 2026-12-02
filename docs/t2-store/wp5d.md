# WP5d: blob stores and notifiers

Branch `t2-store-blobs` (from `t2-store`). Packages `@haraka/blob-fs`, `@haraka/blob-s3`, `@haraka/notify`; kits
`conformance/store/blob-kit.ts`, `conformance/store/notifier-kit.ts`. No new npm dependency.

## Built

- **blob-fs** `createFsBlobStore({ dir, pageSize? })` (async: creates `<dir>/tmp`). Files at `<dir>/<ab>/<sha256>`
  (one shard level, 256 dirs). Commit: tmp file written while hashing → `utimes` of the final path (exists:
  `created: false`, no fsync) → else fsync tmp, `link` into place (atomic, never replaces; `EEXIST` = a concurrent
  writer won), fsync the shard dir (and `<dir>` when the shard is new) → unlink tmp. Directory fsyncs are grouped:
  a commit waits for an fsync of its directory that started after its link, so commits arriving while one runs share
  the next. Ids that are not lower-case sha256 hex are
  treated as missing (no path traversal). Ranged reads via `FileHandle.createReadStream`.
- **blob-s3** `createS3BlobStore({ endpoint, bucket, region, accessKeyId, secretAccessKey, sessionToken?,
  forcePathStyle, prefix, spoolBytes?, tmpDir?, pageSize? })`. `signV4` (header SigV4), `createS3Client` (PUT, GET
  with Range, HEAD, DELETE, ListObjectsV2 with continuation, CreateBucket). Writers buffer up to 1 MiB, then spool to
  `tmpDir`; commit HEADs (for `created`), then PUTs with the id as `x-amz-content-sha256` (body = Buffer or
  `fs.openAsBlob`). 404 → `BLOB_NOT_FOUND`, 416 (start past the end) → empty stream, 5xx/429/network →
  temporary `BLOB_IO`, other statuses → permanent `BLOB_IO` with the S3 error code.
- **sweep** (the parent's `BlobStore.sweep(referenced, { graceMs }, signal)`): both drivers delete only ids that
  `referenced` rejects and whose age (mtime / `LastModified`) exceeds `graceMs`; a `created: false` commit resets the
  age (fs: `utimes`; s3: re-PUT). fs moves each candidate into `tmp/gc-<id>-*` first, re-stats it and restores it if a
  writer refreshed it meanwhile; a crashed sweep's `gc-` files are restored (fresh or referenced) or deleted by the next
  sweep. s3 re-HEADs before each DELETE. Stale tmp/spool files older than `graceMs` are removed (not counted in
  `removed`/`bytes`); in-process open writers' files are kept.
- **notify** re-exports `createInProcessNotifier`. `createIpcNotifierHub({ socketPath })` / `createIpcNotifier({
  socketPath, minDelayMs?, maxDelayMs?, queueLimit? })`: NDJSON frames `sub`/`unsub`/`pub` → `subbed`/`beacon`,
  `modseq` as decimal string; the hub forwards only to sockets subscribed to the account (publisher included);
  clients filter with `beaconMatches`. A live socket path is refused, a stale one replaced. `createRedisNotifier({ url
  | host, port, username?, password?, channelPrefix?, onError? })`: own RESP2 client, PUBLISH and SUBSCRIBE on two
  connections, one channel per account. Both reconnect with backoff + jitter, resubscribe, queue publishes while down
  (bounded, oldest dropped) and never throw from `publish`.
- **Resync rule:** when the hub/Redis confirms an account's subscription (first subscription in the process, and
  after every reconnect) each listener of that account gets `{ account, mailbox: null, modseq: 0n, types: [] }`
  (`isResyncBeacon`): pull `changesSince`. Confirmation-driven, so there is no gap between "subscribed" and "active".
- **Kits.** `blobStoreConformance(name, create)` (round trips incl. empty/1 byte/multi-chunk/binary/5 MB, id = sha256,
  ranges incl. empty and past the end, single instance, abort, finished-writer `BLOB_IO`, missing id, delete, paged
  list exactly once, sweep young/old/referenced/re-committed, aborted signals) runs against memory, fs and s3.
  `notifierConformance(name, create)` (set matching, other accounts, exact bigint/types, unsubscribe/abort/pre-aborted
  signal, re-subscribe, close) runs against in-process, IPC and Redis; its `settle()` barrier works on any bus that
  keeps one connection's frame order.

## Numbers (macOS arm64, APFS, shared disk with other agents: noisy)

- Tests: blob-fs 27, blob-s3 40 (incl. 13 SigV4 vectors and the kit on s3mock), notify 27, kits 15 + 6 on
  memory/in-process.
  Full suite 399 tests, 0 failures. Coverage 100/100/100 for blob-fs, blob-s3, notify; conformance group
  100/95.99/99.07.
- kill -9 test (5 kills, 4 writer loops, random 50–400 ms): e.g. 122 acknowledged blobs all intact, 12 complete but
  unacknowledged blobs and 17 tmp files left; sweep(graceMs 0) leaves exactly the acknowledged set and an empty tmp/.
- blob-fs, new 10 KB blobs, commits/s (`node packages/storage/blob-fs/test/fixtures/throughput.ts /tmp 3`; the machine was
  loaded by other agents, a lone 10 KB write took 1.6 ms):

  | writers | two shard levels, fsync per dir | one level + grouped dir fsync | same, `UV_THREADPOOL_SIZE=64` |
  | --- | --- | --- | --- |
  | 1 | 56 | 72 | 117 |
  | 8 | 111 | 143 | 220 |
  | 32 | 138 | 162 | 279 |
  | 128 | 208 | 213 | 337 |

  The ceiling is the per-file fsync: bare `open+write+fsync+close` of 10 KB files reached 262/324/383/512 per second
  at 1/8/32/128 writers (714 at 128 with 64 threads). One file per blob therefore cannot reach the M4 1,000 msg/s
  APPEND target on this machine; that needs blobs appended to shared segment files with one fsync per batch (a pack
  format with its own index and compaction), which I did not build. Duplicates skip the fsync: 560–3,000/s.
- IPC hub, same process, unix socket: 1000 pipelined beacons at ~280k/s; publish → delivery p50 0.02 ms, p99 0.13 ms.
- Container tests: s3mock suite ~6 s (the sweep test waits 2.3 s for 1 s `LastModified` resolution), valkey suite
  ~1.3 s incl. a `docker restart`.

## Gaps

- fsync is `fsync(2)`, not `F_FULLFSYNC` on macOS; no power-loss test (kill -9 only).
- One file fsync per new blob caps throughput (see Numbers); a segment/pack format is the next step.
- s3: one race left (a deduplicating commit between the sweep's HEAD and DELETE); grace must exceed clock skew to the
  S3 server. No multipart upload (single PUT ≤ 5 GiB); no retries on temporary errors (the caller retries).
  s3mock checks no signatures, so SigV4 is proven by the AWS vectors only, not against a real AWS endpoint.
- notify: a frame written into a connection just before it breaks is lost; it is covered by the subscriber's resync
  only if the subscriber's connection broke too. No backpressure on slow hub clients. No `rediss://` (TLS) and no
  Redis Cluster / Sentinel. No log lines (drivers do not log; Redis exposes `onError`).
- `sweep` assumes one sweeper per directory/bucket at a time.

## Requests (outside my edit scope)

- `packages/storage/store/src/blob.ts`: I added the `sweep` signature exactly as specified, and a minimal `sweep` in
  `packages/storage/store/src/memory/blob.ts` (a `written` Map refreshed on every commit) so the branch compiles and the kit
  runs on memory. Replace with yours at merge if you have one.
- `package-lock.json`: `npm install` added the three workspace links (needed for `test/workspace-resolution.test.ts`
  and `npm ci`).
- Pre-existing on the base commit, not mine: `npm run format:check` fails on `tools/coverage/{gate,lcov,run}.ts`
  (fix: `npx biome format --write tools/coverage`), and the coverage gate fails on `packages/storage/store` because
  `src/uidset.ts` has no tests (0/9 functions).

## Re-run

```sh
npm ci
node --test packages/storage/blob-fs/test/*.test.ts            # incl. the kill -9 test
node --test packages/storage/blob-s3/test/*.test.ts            # starts/removes haraka-v4-t2s-s3mock (adobe/s3mock)
node --test packages/storage/notify/test/*.test.ts             # starts/removes haraka-v4-t2s-valkey (valkey/valkey)
node --test test/conformance/blob-kit.test.ts test/conformance/notifier-kit.test.ts
npm run ci
```

Containers bind 127.0.0.1 on a free port and are removed in `after()`. Images kept: `adobe/s3mock:latest` (134 MB),
`valkey/valkey:latest`.

## Sources read

- AWS: "Signature Calculations for the Authorization Header: Transferring Payload in a Single Chunk" (S3 developer
  guide; the four S3 example signatures), the AWS SigV4 test suite as vendored in botocore
  `tests/unit/auth/aws4_testsuite` (Apache-2.0; nine cases copied into `packages/storage/blob-s3/test/fixtures`), S3 API docs
  for PutObject, GetObject (Range, 416), HeadObject, DeleteObject, ListObjectsV2, CreateBucket.
- Redis protocol spec (RESP2) and pub/sub docs (redis.io), Valkey docs.
- RFC 3986 (unreserved set).
- MIT trial build `/Users/matt/Dev/haraka-v4-spike-store/src/store/blobs.ts` + RESULTS.md (write path, verify gaps);
  research 08 §6.
- No source of AGPL/GPL/LGPL/EUPL projects and no MinIO source.
