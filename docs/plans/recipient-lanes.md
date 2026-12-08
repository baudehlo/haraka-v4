# Plan: recipient routing by lanes (haraka/Haraka#3706)

Matt Simerson's proposal ([haraka/Haraka#3706](https://github.com/haraka/Haraka/issues/3706)): give each recipient a
**lane**, the plugin that will deliver it; group by lane at the queue step; store only lane + key in the queue and
resolve the hop on every attempt; retire `queue.wants`, `queue.next_hop` and `notes.discard`.

This note says where Haraka v4 already is, where it differs, and what we want: **lanes as v4's native routing model,
with v3 plugins mapped onto them**. Delivery controls after routing (MX-site grouping, IP pools,
shaping, KumoMTA-class bulk sending) are in the [bulk outbound plan](bulk-outbound.md).

## Where v4 is today

| #3706 asks for                                                        | v4 today                                                                                                                                                                                                                                                                                                                                                   | Gap                                                                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Routing decided per recipient                                         | Yes. The core queue step (`queue-default.ts`) gives **each recipient** a `Destination` (`class`, `domain`, `transport`, `relay`) and the queue splits a message into one item per destination (`packages/storage/queue/src/item.ts`). Local recipients go to the `local` class (the mail store, `deliver`), the rest to `remote` per domain. | The destination comes from the domain's class, not from the plugin that accepted the recipient: there is no "owner" recorded at RCPT. |
| One queue step instead of a first-OK race                             | Partly. The core default enqueue handles everything no plugin takes, per recipient. But v3 `queue` plugins still run first and the first OK still takes the **whole** transaction, arbitrated by `queue.wants` (`plugins/plugin-bundled/src/lmtp.ts`, `smtp-forward.ts`).                                                                                  | Same race as v3 for v3 queue plugins.                                                                                                 |
| Group by lane, key, domain                                            | Ready queues and concurrency are per destination = class + domain + transport + relay.                                                                                                                                                                                                                                                    | No lane/key in the grouping.                                                                                                          |
| Store lane + key, resolve the hop each attempt (Postfix model)        | Half. The `route` transform hook runs on **every delivery attempt** (`outbound/src/runner.ts`) and can override transport/relay; MX is looked up per attempt. But the queue item also **stores** `transport` and `relay` decided at enqueue.                                                                                                               | Hop fields persisted in the queue item.                                                                                               |
| Consumer lanes (discard, quarantine, qmail-queue, in-session forward) | `deliver` handles per-recipient discard/quarantine (Sieve, junk) for local mail; v3 queue/discard, quarantine, qmail-queue run as v3 queue plugins (whole message).                                                                                                                                                                                        | Whole-message only for v3 consumers.                                                                                                  |
| Inbound mail no plugin queues                                         | With the `deliver` service it is stored; without it, v3's 451 (since 2a6df167).                                                                                                                                                                                                                                                                            | Fine as is.                                                                                                                           |
| Alias targets added at DATA                                           | Expanded per recipient at delivery (`deliver`, `max_expansion`), each target re-routed (local or remote) and ARC-sealed when forwarded.                                                                                                                                                                                                                    | v3 aliases plugin targets added at DATA still have no lane.                                                                           |
| Bounces to local senders                                              | DSNs are queued as class `dsn` to the sender's domain; local senders are delivered locally (no self-MX loop).                                                                                                                                                                                                                                              | Fine as is.                                                                                                                           |

## Built

- Lane owners: a native plugin's `lane` spec or a v3 plugin's `this.register_lane()`; core owns `discard`. The `rcpt`
  accept records the lane (the owner's, or one the accept names) and an optional `laneKey`
  (packages/kernel/haraka/src/lanes.ts, smtp/session.ts).
- Exclusive lanes defer a recipient of another lane or key at RCPT; recipients added at DATA are queued apart.
- The queue step: one lane (or none) runs as before; otherwise each share runs the `queue` chain alone with its own
  recipients and `queue.wants`, consumers first, and a share no plugin takes goes to the default queue.
- The default queue stores a non-consumer lane and key on the item (`Destination.lane`, `laneKey`), never the hop.
  Only the owner's `get_mx` answers for it on each attempt; with no answer (an orphaned lane) outbound defers and
  logs, and never asks DNS.
- v3: `queue.wants`, `queue.next_hop`, `notes.discard` and a relaying flip (relay `dest_domains`) written during one
  recipient's `rcpt` hooks route that recipient (precedence: explicit lane, `notes.discard`, `queue.wants`).
- Native `queue/smtp_forward` owns the exclusive lane `smtp_forward` (`check_recipient`); native `queue/lmtp` owns
  `lmtp` and resolves its target per attempt.

Not built yet: a configured default lane for recipients no owner accepted; `deliver` (the `local` class) as a lane;
dropping the `transport`/`relay` stored on items queued without a lane; the shared v3 side (item 5).

## What we want (v4)

1. **Lanes are v4's native routing model.** A plugin (native or v3) registered as a lane owner records the lane when
   its `rcpt` hook accepts. Core keeps lane + key on the recipient; plugins that own no lane accept without one.
2. **The queue step groups by lane.** Consumer lanes get only their recipients; everything else becomes queue items
   per (lane, key, domain). The `local` store delivery (`deliver`) is a lane like any other, not a special class.
3. **Store lane + key, never the hop.** v4's queue item drops the persisted `transport`/`relay`; the lane owner's
   `get_mx`/`route` resolves it on every attempt (v4's `route` hook already runs per attempt). Orphaned lanes (owner
   removed) defer and log, never fall back to DNS.
4. **v3 compatibility through the legacy layer.** `queue.wants`, `queue.next_hop` and `notes.discard` written by v3
   plugins are translated into lanes, so unmodified v3 plugins route per recipient; the deprecated notes keep
   working until v3's own retirement.
5. **Same semantics on both sides.** We'd like v3 and v4 to agree on lane names, the lane/key rules and the
   consumer-lane contract, so a plugin written for one routes the same on the other (as with the shared
   `@haraka/config` work in [haraka/haraka-config#104](https://github.com/haraka/haraka-config/pull/104)).

## On the open rules in #3706

- **smtp_forward's in-session lane is exclusive:** agree (one DATA reply). v4 also defers the other recipients at RCPT.
- **Alias targets added at DATA to an exclusive lane:** queue them separately after the DATA reply (v4 already
  expands aliases at delivery, per recipient); never widen an in-session forward after RCPT.
- **Default lane** for recipients no owner accepted: yes, configured once (`queue.ini`/`outbound.ini`), default
  outbound/inbound by domain as today.
- **Lane key:** a token for its owner only, never a host or credential (agree; v4 queue items are readable by the
  admin API).
- **Orphaned lane:** defer + log, never DNS (agree).
- **How a consumer receives its share:** the message with only that lane's recipients (v4 already streams a
  re-openable body per queue item).
- **Precedence while old notes exist:** an explicit lane beats `queue.wants`; `queue.wants` beats domain defaults.

## Costs we accept

One queue file and one DSN set per lane (v4 already splits per destination); the `Address` must carry lane + key
through the queue (v4's queue item stores recipients with params already); a lookup per remote recipient for relayed
mail unless `host_list`/the directory marks the domain local (v4 has both).
