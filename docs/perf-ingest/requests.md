# perf-ingest Requests for Shared Files

- `CHANGELOG.md`: add entry `perf(ingest): direct-local delivery, SMTP/directory/outbound hot paths` on merge.
- `packages/kernel/haraka/README.md` (not in exclusive ownership): optionally note `direct_local` (`false`) in the `deliver.ini` configuration table row.
- `test/bench/mailbox.test.ts` (outside exclusive ownership): optionally add `--direct-local` CLI assertion (already unit-tested via `writeMailboxInstance` in `packages/kernel/haraka/test/direct-local.test.ts`).
