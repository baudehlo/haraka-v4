# perf-ingest Status

## Done

1. **Opt 1 — Lever 4 (`deliver.ini [main] direct_local`, default `false`)**:
   - Added `direct_local: 'bool=false'` to `deliverSchema` and exported `directDeliverRef` (`DirectDeliverHandle`) from
     `@haraka/deliver`, provided by `deliverService` (`packages/kernel/haraka/src/deliver-service.ts`).
   - Added `tryDirectLocal` and `allLocalRecipients` in `packages/kernel/haraka/src/queue-default.ts`, wired into
     `SessionDriver.#queue` and `#refusedAtData` (`packages/kernel/haraka/src/smtp/session.ts`).
   - Preserves all durability, Sieve, vacation, quota, backscatter, `Authentication-Results`, `Received`, `queue_ok`,
     and `assertLogIds` invariants; falls back cleanly to the FS queue for only unsettled recipients on deferral,
     transient store error, mixed local+remote, or `NOTIFY=SUCCESS`.
   - Added `--direct-local` CLI flag to `bench/mailbox/run.ts`.
   - Documented in `packages/services/deliver/README.md` and `docs/guide/README.md`.
2. **Opt 2 — Directory & Refusal Deduplication**:
   - `packages/services/auth/src/directory/sqlite.ts`: synchronous fast path (`syncOrQueued`) when no transaction/queue
     work is pending, fast `SELECT ` check, and 0/1-string-param cache key avoiding `JSON.stringify`.
   - `packages/services/deliver/src/service.ts`: `refusalOf` reuses `accountCache` via `existingCachedAccount` instead
     of opening/closing a fresh `AccountStore` per check; `refusal` accepts a lazy `() => Promise<PendingMessage>`
     loader + `size`.
   - `packages/kernel/haraka/src/smtp/session.ts`: `#refusedAtData` passes a lazy loader (skipping body copy and
     `jsonNotes` when no Sieve script exists) and skips duplicate refusal when `direct_local` handles it in one pass.
3. **Opt 7 — `@haraka/smtp` Hot Path (100% coverage)**:
   - `packages/protocols/smtp/src/reply.ts`: single-line fast path in `formatReply`.
   - `packages/protocols/smtp/src/server-engine.ts`: pre-indexed `#mailRules` / `#rcptRules` maps on `EHLO`/`LHLO` and
     `extensions-changed`, plus zero-alloc `#flush()` when no adjacent writes exist.
4. **Opt 8 — `SmtpTransaction` & `jsonNotes`**:
   - `packages/kernel/haraka/src/smtp/state.ts` + `session.ts`: added `SmtpTransaction.recipientOf(raw)` to eliminate
     O(N²) `txn.rcpts` rebuild on `RCPT`.
   - `packages/kernel/haraka/src/queue-default.ts`: fast-path empty `jsonNotes`.
   - `packages/kernel/haraka/src/smtp/session.ts`: per-second cached RFC 5322 date string in `#received`.
5. **Opt 11 — Outbound Client Timer & Pool-First Reuse**:
   - `packages/services/outbound/src/client.ts`: single reusable unref'd deadline timer (`timer.refresh()`), cleared on
     `close()`; resets `bodyUsed = false` at start of each `transaction()` for reused pooled sockets.
   - `packages/services/outbound/src/transport.ts`: pool-first reuse keyed by `(port, exchange, bindIp, mode, auth,
     implicitTls)` before calling `resolveHost`, preserving DANE, MTA-STS, TLS policy, and `localMxOk` checks.

## Gaps

- None for Package 1 scope. Shared-file suggestions are listed in `docs/perf-ingest/requests.md`.

## Re-run Commands

```sh
node bench/smtp/budget.ts
node bench/mailbox/run.ts --accounts 4 --conns 16 --size 4096 --duration 5 --nodes 0 --store-processes 1 --search none --queue-fsync true --store-fsync true --direct-local
node bench/mailbox/run.ts --accounts 4 --conns 16 --size 4096 --duration 5 --nodes 0 --store-processes 1 --search none --queue-fsync false --store-fsync false --direct-local
node bench/outbound/run.ts --only v4
npm run ci
```
