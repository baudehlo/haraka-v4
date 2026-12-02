# x-backscatter requests

## CHANGELOG.md (Unreleased)

- feat(outbound): [dsn] unverified, no backscatter DSNs
- feat(haraka): refuse known failures at RCPT and DATA
- feat(sieve): no vacation to unverified senders
- feat(sieve): refuse bounces to unverified SRS senders

## docs/decisions/README.md

Row: "Backscatter: nothing is sent to an unverified envelope sender after the 250; known refusals at RCPT/DATA;
`outbound.ini [dsn] unverified = drop` (sec-web O1) | docs/x-backscatter/DECISIONS.md | `[dsn] unverified = send`".

## docs/sec-web/FINDINGS.md (sec-web)

O1: decided and fixed by x-backscatter, see docs/x-backscatter/DECISIONS.md.

## plugins/plugin-bundled (queue/lmtp)

`queue/lmtp` enqueues with `notes: {}`; copy the transaction notes (`jsonNotes(txn.notes.legacy)`, as the core queue
default does) so the `sender_auth` verdict travels and its DSNs to verified senders are not dropped.

## packages/storage/queue (optional)

`senderVerified` belongs with `QueueItem`; it lives in `@haraka/deliver` only because of package ownership (D9).
