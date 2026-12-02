# x-backscatter status

Owner decision on sec-web O1 (backscatter after acceptance): done. Rule and choices: [DECISIONS.md](DECISIONS.md).

## Done

- Sender verdict (`sender_auth` note) written after `data_post`, carried in the queue item and in forwards
  (`@haraka/deliver` `senderAuth`/`senderVerified`).
- Before the 250 (sessions that do not relay, local domains): RCPT refuses disabled mailboxes, alias loops and full
  mailboxes; end of DATA for one recipient refuses quota by size and the recipient's Sieve `reject`/`ereject`
  (`DeliverService.refusal`, `recipientCheckRef`, the Sieve runner's side-effect-free `refusal`).
- Envelope of unverified senders: `NOTIFY=SUCCESS` removed, `RET=FULL` → `HDRS`.
- Backstop in `queueDsn`: no success/relayed DSNs to unverified senders; failure/delay DSNs only with
  `outbound.ini [dsn] unverified = send`, headers only; a suppressed DSN is logged at notice with its `queue_id`.
- SRS: unverified senders get addresses under a derived key; bounces to them are refused at RCPT (550 5.7.1).
- Vacation (Sieve and JMAP VacationResponse): no response to unverified senders, not tracked.

## Every path that sends mail to an envelope sender

| Path | Before | Now |
| ---- | ------ | --- |
| Sieve `reject`/`ereject` at delivery (deliver → `DsnReporter.final` → `queueDsn`) | DSN | one recipient: 550 at DATA; several: DSN only to verified senders |
| Store refusal at delivery (quota, size, permission) | DSN | full mailbox: 552 at RCPT or DATA; otherwise DSN only to verified senders |
| Unknown / disabled / looping recipient | 550 5.1.1 at RCPT; disabled and loops bounced | all at RCPT |
| Outbound failure, expiry, delay notice (runner → `queueDsn`) | DSN | verified only (or `send`, headers only) |
| `NOTIFY=SUCCESS` (`delivered`, `relayed`) | DSN, RET as asked | never to unverified; NOTIFY rewritten on accept |
| Failed forward/redirect (forward item → `queueDsn`) | DSN through SRS | judged by the original sender's verdict (notes copied) |
| Remote bounce of our forward to an SRS address | relayed to the original sender | refused at RCPT when the original was unverified |
| Sieve `vacation`, JMAP VacationResponse | reply (RFC 5230 checks) | verified senders only |
| Sieve `notify :mailto` | to the script's address | unchanged (not the envelope sender) |
| MDN (JMAP) | user action | unchanged |
| LMTP-in | per-recipient replies | unchanged; items count as verified (front MTA) |
| v3 plugins' own mail (`outbound.send_email`) | queued | unchanged (made here, verified) |

## Tests (each failed before the change, except the verified-sender guard)

- `packages/kernel/haraka/test/backscatter.test.ts`: end to end through `createServer` with a forged (SPF fail) and a good
  (SPF pass) sender: RCPT refusals, Sieve reject at DATA, quota by size at DATA, no DSN for Sieve reject and quota at
  delivery, NOTIFY/RET rewrite, verified sender keeps full RFC 3461 reports, SRS bounce refused, `unverified = send`.
- `packages/services/outbound/test/backscatter.test.ts`: runner DSNs (failed, success) for verified, unverified, note-less
  items and `send`.
- `packages/services/deliver/test/refusal.test.ts`, `sender.test.ts`; `packages/protocols/sieve/test/runner.test.ts` (refusal, SRS
  marks), `delivery.test.ts` (vacation gate, redirect SRS mark).
- Changed: `packages/kernel/haraka/test/local-bounce.test.ts` (DSN machinery tests now use a trusted client),
  `packages/protocols/managesieve/test/suite.test.ts` (an SPF record for its sender, so the vacation answers).

Re-run:

```sh
node --test packages/kernel/haraka/test/backscatter.test.ts packages/services/outbound/test/backscatter.test.ts \
  packages/services/deliver/test/refusal.test.ts packages/services/deliver/test/sender.test.ts
node --test 'packages/protocols/sieve/test/**/*.test.ts'
```

## Gaps

- No per-item queue history: the suppression is a log line bound to `queue_id` (D5).
- Without `deliver.ini [srs] secret`, a remote MX bounces forwarded mail straight to the original sender (D7).
- Checks before acceptance skip `deliver_resolve`/`deliver_sieve`/`deliver_classify` plugins (no queue item yet);
  delivery may still refuse, and then D5 applies.
- `queue/lmtp` (`plugin-bundled`) enqueues with empty notes, so its items count as unverified (requests.md).
- v3 `spf` plugin results are not read; the native `spf`/`dkim` checks are.
