# x-backscatter decisions

Owner decision on sec-web O1 (docs/sec-web/FINDINGS.md): backscatter after acceptance. One rule, applied at its choke
points:

> Mail whose envelope sender is not verified never makes this server send mail to that sender after the 250. What the
> server can know before the 250, it says in the SMTP reply instead.

Decided by x-backscatter on 2026-12-01 (Matt S. asked the agents to decide and record). Each row: decision, why, the
main alternative, how to change it.

## D1 What "verified" means

- **Decision.** A transaction's envelope sender is verified when the client authenticated, the session relays (a
  trusted client: AUTH, a v3 relay ACL), SPF for MAIL FROM is `pass`, or a DKIM signature passes whose `d=` is the
  MAIL FROM domain or a parent of it. The SMTP session writes the verdict after `data_post`, before the `queue` hook,
  into the transaction notes as `sender_auth` (`{ verified, by, spf }`), so it travels in the queue item and in every
  forward made from it. A queue item without the note counts as verified when it came from an authenticated client or
  was made here (no remote IP: JMAP, Sieve, DSNs, v3 `send_email`), and as unverified otherwise.
- **Why.** The DSN goes to the envelope sender, so the test must be about that address. SPF `pass` proves the client
  may send for it; a DKIM signature by the same domain (or a parent, whose owner controls the child) does too. DMARC
  `pass` alone proves the header From, which can differ from the envelope sender; when it is the same domain, the
  DKIM rule already counts it. Child or sibling `d=` domains do not align: a subdomain host could vouch for its parent.
- **Alternative.** Count DMARC `pass`, or relaxed alignment by Organizational Domain (needs the PSL or the DNS tree
  walk at queue time). Without the `spf`/`dkim` checks in `config/plugins` no internet sender is verified; requiring
  them was rejected because a missing check must not open the hole.
- **Change.** `senderAuth` and `senderVerified` in `packages/services/deliver/src/sender.ts`; the note is written by
  `recordSenderAuth` in `packages/kernel/haraka/src/smtp/backscatter.ts`.

## D2 Refuse before the 250 where the outcome is known

- **Decision.** On sessions that do not relay, for local domains:
  - RCPT: unknown (550 5.1.1, as before), disabled mailbox (550 5.2.1), alias loop (550 5.4.6), and a mailbox at its
    message limit or with no byte left (552 5.2.2).
  - End of DATA, one accepted local recipient: the message size against the quota (552 5.2.2) and the recipient's
    Sieve `reject`/`ereject` (550 5.7.1 with the script's reason). RFC 5429 §2.1.1 prefers refusing in the protocol
    for both actions when the server still can.
  The delivery step answers through `DeliverService.refusal` (`recipientCheckRef`): resolve (no `deliver_resolve`
  plugins, they need a queue item), quota, and the runner's `refusal`, which interprets the script without side
  effects (no vacation, notify or duplicate tracking). An address that reaches several accounts is refused only when
  every account refuses; a forward or an unknown branch means accept. A failing check accepts (logged).
- **Why.** A refusal in the SMTP reply goes to the client that sent the message, never to a forged address, and the
  real sender learns at once. 552 at RCPT keeps the permanent 5.2.2 delivery already used.
- **Alternative.** 452 4.2.2 (temporary) for a full mailbox, so mail arrives once space is freed; Dovecot's
  `quota_full_tempfail`. Authenticated submissions are not checked: their DSNs are wanted (RFC 3461).
- **Change.** `#defaultRcpt`, `#refusal`, `#refusedAtData` in `packages/kernel/haraka/src/smtp/session.ts`; `refusal` in
  `packages/services/deliver/src/service.ts`. A Sieve reason that is not printable ASCII becomes "Rejected by the recipient"
  (`smtpRefusal`, RFC 5321 §4.2 reply text).

## D3 Messages with several recipients are accepted (conservative answer)

- **Decision.** The end-of-DATA check runs only for one recipient. With several, the message is accepted; a refusal at
  delivery goes through the DSN rule (D5).
- **Why.** SMTP has one reply for all recipients after DATA (LMTP has one each). Refusing all for one recipient's
  filter loses mail for the others; evaluating every recipient's script at DATA doubles Sieve work for large mailings.
- **Alternative.** Answer 452 4.5.3 to every RCPT after the first local one whose account has a script, so the client
  sends one recipient per transaction (Postfix-style splitting); costs a retry delay for every multi-recipient message.
- **Change.** The `accepted.length !== 1` guard in `#refusedAtData`.

## D4 The envelope of an unverified sender loses what would mail it later

- **Decision.** For an unverified sender the session removes `SUCCESS` from each `NOTIFY` (an empty list becomes
  `NEVER`) and turns `RET=FULL` into `HDRS` before queuing. Recorded in the change log (`haraka explain`).
- **Why.** "NOTIFY=SUCCESS is never honoured" must hold for the next hop as well: a relayed message (relay domains,
  SRS bounces) would otherwise ask a DSN-capable peer to report success to the forged address.
- **Alternative.** Leave the envelope and only filter our own DSNs (D5 does that too).
- **Change.** `recordSenderAuth` in `packages/kernel/haraka/src/smtp/backscatter.ts`.

## D5 The DSN backstop is `queueDsn`

- **Decision.** Every DSN this server makes is queued by `queueDsn` (`packages/services/outbound/src/dsn-queue.ts`): the
  outbound runner's failed, delayed and relayed reports, and the delivery step's failed and delivered reports through
  `DsnReporter.final`. For an unverified sender it sends no `delivered`/`relayed` report, sends `failed`/`delayed`
  reports only with `[dsn] unverified = send` and then with headers only (RET=HDRS), and otherwise logs at notice
  `<action> DSN for <rcpts> to <sender> not sent: sender not verified (unauthenticated, spf=<result>, no aligned DKIM
  pass)` bound to the item's `queue_id` and `trace_id`.
- **Why.** One choke point covers Sieve reject at delivery, store refusals (quota, permission, size), expired retries,
  remote refusals of forwards and relayed mail, and delay notices.
- **Alternative / gap.** The task asked to record the suppression in the queue item's history. `QueueStore` keeps no
  per-item history and removes an item once every recipient is final, so the log line bound to `queue_id` is the
  record. A history field would be a WP0 queue change (`docs/wp0/changes.md`).
- **Change.** `queueDsn`.

## D6 One knob: `outbound.ini [dsn] unverified = drop | send`

- **Decision.** Default `drop`. It governs failure and delay DSNs, vacation responses and relayed SRS bounces to
  unverified senders. `send` restores them, headers only. NOTIFY=SUCCESS and RET=FULL (D4) do not depend on it. Read
  live (config reload); without the `outbound` service the rule is `drop`.
- **Why.** The knob belongs to the DSN owner; the vacation and SRS paths read it through `DsnReporter.unverified`.
- **Change.** `outboundConfigShape.dsn.unverified`.

## D7 Forwards and SRS bounces

- **Decision.** Alias forwards and Sieve redirects copy the item's notes and origin, so a DSN about the forward is
  judged by the original sender's verdict (D5). With SRS (`deliver.ini [srs] secret`), the sender of a message from an
  unverified sender is rewritten under a derived HMAC key (`secret + "\0unverified"`); the address format is unchanged.
  A bounce to such an address is refused at RCPT with 550 5.7.1 (`drop`), so a remote MX's bounce of our forward does
  not reach the forged address. Addresses made before this change verify under the plain key and relay as before.
- **Why.** Stateless: no table of forwarded senders. The remote MTA drops its refused null-sender bounce (RFC 5321
  §6.1).
- **Alternative.** Forward mail from unverified senders with a null sender (no bounce can come back, but forwarded mail
  then looks like a DSN), or keep a state table.
- **Gap.** Without an SRS secret forwards keep the original sender, and a remote MX bounces straight to it; set
  `deliver.ini [srs] secret`.
- **Change.** `srsForward(sender, opts, verified)`, `srsLookup` in `packages/protocols/sieve/src/srs.ts`; the RCPT branch in
  `#defaultRcpt`.

## D8 Vacation, notify, MDN, LMTP

- **Decision.** Vacation (scripts and the JMAP VacationResponse) sends nothing to an unverified sender under `drop`
  and does not track it, so a later verified message from that sender still gets the response. The RFC 5230 §4.6
  safeguards (null sender, `Auto-Submitted`, list headers, own address, To/Cc check) are kept; they do not detect a
  forged sender. `notify :mailto` goes to an address the script owner chose, not to the envelope sender: unchanged.
  MDNs are sent only by a user's JMAP action: unchanged. LMTP-in answers per recipient, so the front MTA makes any DSN;
  its items carry a verified `relay` verdict (the front MTA accepted the mail and owns the policy), so vacation still
  answers through LMTP-in. Alternative: read the front MTA's Authentication-Results.
- **Change.** `deliver.ini [vacation] unverified = inherit | drop | send` (default `inherit`, following `outbound.ini [dsn] unverified`); `SieveInput.autoReply` is set by the delivery step from `mayReply` and checked in the runner's vacation loop.

## D9 Where the verdict code lives

- **Decision.** `@haraka/deliver` (`sender.ts`). `outbound` now depends on `deliver`.
- **Why.** `sieve`, `outbound` and `haraka` all read it. `sieve` cannot depend on `outbound`, which depends on
  `haraka`, which depends on `sieve`; `deliver` depends on none of them.
- **Alternative.** `@haraka/queue` (the natural home, owned by another agent; requested in requests.md).
