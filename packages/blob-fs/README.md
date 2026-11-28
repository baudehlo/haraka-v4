# @haraka/blob-fs

`BlobStore` driver: content-addressed files at `<dir>/<ab>/<sha256>`, stored byte for byte.

```ts
const blobs = await createFsBlobStore({ dir: '/var/lib/haraka/blobs' })
```

- Write path: stream to `<dir>/tmp` while hashing, fsync, hard-link into place (atomic, never replaces an existing
  blob), fsync the shard directory, unlink the tmp name. `commit()` resolves only after that. Concurrent commits to one
  shard share directory fsyncs: a commit waits for an fsync that started after its link.
- One shard level (256 directories), so concurrent commits often share a directory fsync.
- Each new blob still costs one file fsync; for more fs threads set `UV_THREADPOOL_SIZE` (default 4) in store
  processes.
- Identical bytes are stored once; a second commit returns `created: false` and refreshes the blob's mtime.
- A `kill -9` leaves at most tmp files and unreferenced blobs. `sweep` removes both.

## Sweep safety rule

`sweep(referenced, { graceMs })` deletes a blob only when `referenced(id)` is false **and** its mtime is more than
`graceMs` old. Every commit sets or refreshes the mtime, so a blob whose mail store row has not committed yet stays
inside the grace period. The caller must commit the row that references a blob within `graceMs` of `commit()`
resolving. A sweep moves each candidate aside first and restores it when a writer refreshed it meanwhile; a crashed
sweep's leftovers are restored or deleted by the next one. Run one sweep at a time per directory.
