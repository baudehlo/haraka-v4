# x-wiring status

## Done

1. **Local bounces** (RFC 5321 §6.1). A permanent local delivery failure, or expiry after `LOCAL_RETRY_SCHEDULE`,
   queues an RFC 3464 DSN through the outbound DSN builder before the attempt is recorded; NOTIFY (incl. NEVER and
   SUCCESS → `delivered`), RET, ENVID and ORCPT as for remote mail; never to a null sender. Decisions W1–W7.
   Tests: `packages/haraka/test/local-bounce.test.ts` (createServer e2e), `packages/deliver/test/worker.test.ts`
   (`report` seam: expiry, failing report).

## Gaps

- No delay notices for local deferrals (W5).
- After an attempt that could not be recorded, the worker retries on the next queue wake-up, not on a timer at lease
  expiry (pre-existing).

## Re-run

```sh
node --test --test-force-exit packages/haraka/test/local-bounce.test.ts packages/deliver/test/worker.test.ts
npm run ci
```
