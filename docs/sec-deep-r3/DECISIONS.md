# sec-deep-r3: Decisions

## D1: `COMPRESS=DEFLATE` bomb threshold (100:1 ratio after 1 MiB inflated, 4 MiB sliding window)

- **Decision.** Enforce a default `maxInflateRatio = 100` once `inflateMinBytes = 1 MiB` has inflated in the sliding window, halving both window counters at `4 * inflateMinBytes`, using `chunkSize: 16_384` and `inflate.bytesWritten` deltas.
- **Why.** Legitimate IMAP commands and 200+ KiB highly-compressible ASCII `APPEND` payloads can reach 300:1–950:1 over small sizes, so gating on `inflateMinBytes = 1 MiB` avoids false positives while still aborting a raw-DEFLATE bomb at ~1 MiB inflated instead of 50+ MiB. Using `inflate.bytesWritten` (bytes zlib actually consumed) rather than bytes written into the writable queue ensures a single 50 KiB TCP packet bomb trips immediately at 1 MiB inflated (~1 KiB consumed -> 1018:1).
- **Alternative.** Fixed per-turn byte cap (rejected: breaks legitimate multi-megabyte `APPEND` uploads) or flat ratio from byte 0 (rejected: breaks small repeated-text IMAP commands).
- **How to change.** Set `BackpressureOptions.maxInflateRatio` (0 disables) and `BackpressureOptions.inflateMinBytes` on `DriverOptions`.

## D2: JMAP `Mailbox/get` live `myRights` on non-owner accounts

- **Decision.** Keep the zero-RPC owner fast-path (`account.isOwn ? SUPPORTED_RIGHTS.mailbox`) and call `account.store.myRights(mb.id, ctx.signal)` for non-owner (shared) accounts instead of reading cached `mb.myRights` from `AccountView.mailboxes`.
- **Why.** `AccountView.mailboxes` refreshes only when the mailbox's store `modseq` moves. Removing a user from a directory group revokes group-granted rights without touching the mailbox ACL; reading stale `mb.myRights` returned revoked `mayShare` and caused `getAcl` to fail with `STORE_NO_PERMISSION` (`serverFail`).
- **Alternative.** Reload `AccountView.mailboxes` on every `Mailbox/get` (more expensive than `myRights` on the requested ids).
- **How to change.** `packages/protocols/jmap/src/mail/mailbox.ts` (`get`).

## D3: Delivery alias/list/group expansion cap (`DEFAULT_MAX_EXPANDED = 1000`)

- **Decision.** Deduplicate visited addresses and group principals across the entire expansion of a recipient (eliminating exponential diamond-DAG blowup) and reject with `550 5.4.6` if total visited targets exceed `maxExpanded` (default 1000), clearing partial locals/forwards.
- **Why.** Matches `max_recipients = 1000` (SI-14) while preventing a single RCPT from amplifying into unbounded outbound forwards or directory queries.
- **Alternative.** Truncate silently at 1000 (rejected: silent mail loss is worse than a clear 550 5.4.6 refusal).
- **How to change.** Pass `maxExpanded` in `ResolveOptions`.
- **Superseded (fix-mail).** Mailing lists exceed 1000 members: the default is 10000 and `deliver.ini [main] max_expansion` sets it (`DeliverServiceOptions.maxExpansion`).

## D4: JMAP Web Push subscription cap (`DEFAULT_MAX_PUSH_SUBSCRIPTIONS = 20`)

- **Decision.** Cap live (unexpired) `PushSubscription` entries per account at 20 by default, returning RFC 8620 `SetError('overQuota')` past the cap, and validate P-256 curve membership of `p256dh` at create time.
- **Why.** 20 concurrent devices per account comfortably covers desktop/mobile/browser clients while capping outbound HTTP push fan-out per email.
- **Alternative.** Rate-limiting outbound pushes only (rejected: still lets an attacker fill account metadata and stall legitimate devices).
- **How to change.** Pass `maxSubscriptions` in `WebPushOptions`.
