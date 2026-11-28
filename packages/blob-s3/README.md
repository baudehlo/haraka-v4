# @haraka/blob-s3

`BlobStore` driver for S3-compatible object storage. No AWS SDK: a SigV4 signer (`signV4`, checked against the AWS
test suite and the S3 documentation examples) and a fetch-based client (PUT, GET with Range, HEAD, DELETE,
ListObjectsV2, CreateBucket).

```ts
const blobs = createS3BlobStore({
  endpoint: 'https://s3.eu-west-1.amazonaws.com',
  region: 'eu-west-1',
  bucket: 'mail-blobs',
  prefix: 'blobs/',
  accessKeyId,
  secretAccessKey,
})
```

- Key = `prefix` + sha256. A writer keeps up to `spoolBytes` (1 MiB) in memory, then spools to a file in `tmpDir`;
  `commit()` HEADs the key (for `created`) and PUTs the bytes with `x-amz-content-sha256` = the id.
- Every commit PUTs, also for bytes already stored: that resets `LastModified`, which `sweep` uses as the age.

## Sweep safety rule

As blob-fs: an object is deleted only when `referenced(id)` is false and its `LastModified` is more than `graceMs`
old. The sweep re-reads `Last-Modified` just before each DELETE. One race remains: a deduplicating commit between
that HEAD and the DELETE. Keep `graceMs` well above the time from blob commit to row commit and above the clock skew to
the S3 server.
