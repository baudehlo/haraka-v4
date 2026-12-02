# x-wiring status

## Done

1. **Local bounces** (RFC 5321 §6.1). A permanent local delivery failure, or expiry after `LOCAL_RETRY_SCHEDULE`,
   queues an RFC 3464 DSN through the outbound DSN builder before the attempt is recorded; NOTIFY (incl. NEVER and
   SUCCESS → `delivered`), RET, ENVID and ORCPT as for remote mail; never to a null sender. Decisions W1–W7.
   Tests: `packages/kernel/haraka/test/local-bounce.test.ts` (createServer e2e), `packages/services/deliver/test/worker.test.ts`
   (`report` seam: expiry, failing report).

2. **Cluster config.** `store.ini` selects `driver = postgres`, `blob = s3`, `search = postgres`,
   `notifier = postgres`, and any driver a plugin registers through `storeDriversExtensionPoint`. `[limits]` and
   `[defaults]` are applied; `tombstone_ttl`, `sharding` and `step_budget` removed. Decisions W8–W17.
   Tests: `packages/kernel/haraka/test/cluster.test.ts` (two createServer nodes on one Postgres + s3mock: SMTP on A, IMAP IDLE,
   SEARCH and FETCH on B; blob in the bucket), `packages/kernel/haraka/test/store-config.test.ts` (extension point drivers,
   default mailboxes, config refusals).
3. **Guide.** `docs/guide/README.md` § Cluster: store.ini and auth.ini for a cluster.

## Gaps

- No delay notices for local deferrals (W5).
- `notifier = redis`/`ipc` not built in (W15); mail tombstones never trimmed (W11); no store GC command.
- The cluster test proves sharing between two servers in one process; no multi-host or load-balancer test.
- After an attempt that could not be recorded, the worker retries on the next queue wake-up, not on a timer at lease
  expiry (pre-existing).

## Re-run

```sh
node --test --test-force-exit packages/kernel/haraka/test/local-bounce.test.ts packages/services/deliver/test/worker.test.ts
node --test --test-force-exit packages/kernel/haraka/test/cluster.test.ts packages/kernel/haraka/test/store-config.test.ts  # Docker
npm run ci
```
