# WP0 interface changes

Every change to a WP0 interface after the freeze: date, package, change, why, who is affected.

| Date | Package | Change | Why | Affected |
| --- | --- | --- | --- | --- |
| 2026-11-28 | store | `BlobStore.sweep(referenced, { graceMs }, signal)` added (required) | GC must be safe against appends in flight: a blob commits before the row that references it, and a deduplicated commit (`created: false`) of bytes no row references yet must not be swept. `StoreService.gc` marks, the blob store sweeps by age | every `BlobStore` driver (blob-fs, blob-s3, memory) |
| 2026-11-28 | store | `BlobRange.encoding?: string` added | `openPart` with `decode: true` (BINARY[], RFC 3516) needs the part's Content-Transfer-Encoding; `resolvePart` sets it | imap session (BINARY), anyone building a `BlobRange` by hand |
| 2026-11-28 | store | TSDoc only: `AccountDriver.expunge` removes `\Deleted` messages within `uids` | the WP0 text did not say; RFC 9051 EXPUNGE and RFC 4315 UID EXPUNGE semantics | drivers (all follow it), imap session |
