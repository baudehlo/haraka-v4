# Haraka v4 compared: Haraka v3, Postfix, KumoMTA, Stalwart, Dovecot (EC2, Linux)

For Matt's information. Every server ran black box (its official container or distribution package, its own
documentation for configuration and tuning); no source of an AGPL/GPL/EPL server was read. Configs, scripts and every
setting with its documentation link: [bench/ec2/](../../bench/ec2/) and
[bench/ec2/COMPETITORS.md](../../bench/ec2/COMPETITORS.md). This page shows the latest run of each server only; git
history has the earlier ones and [RESULTS.md](RESULTS.md) the fixes between them.

## Method

- Hardware: two c7i.4xlarge (Intel Xeon Platinum 8488C, 16 vCPU, 32 GiB, non-burstable) in one cluster placement
  group in us-east-2a; Ubuntu 24.04, kernel 7.0.0-1018-aws; each with a 100 GB gp3 data volume (6,000 IOPS, 400 MB/s,
  ext4, `noatime`). One box runs the server under test, the other the load generator, the SMTP sink and imaptest.
- One server at a time, a fresh server and data directory per run, median and min–max. Competitors: run
  hv4b-20261202T003446Z (2026-12-02 00:38–03:28 UTC), 5 repetitions with the server order rotated. Haraka v4: run
  hv4b-20261202T221308Z (2026-12-02 22:13–23:07 UTC), 3 repetitions per setting, on a new pair of the same instance
  type.
- The same load generator (`bench/smtpgen`, Node) and the same messages for every server; every message has its own
  Message-ID. Relays deliver to one sink on the load generator (the v4 SMTP engine, PIPELINING, no TLS).
- CPU: the server container's cgroup `cpu.stat usage_usec` (every process of the server, exited ones too). Memory:
  peak cgroup `anon` bytes sampled every 0.5 s.
- Durability: every server syncs accepted mail before its 250, as its documentation describes, except where noted
  (table below, checked with strace). No spam, DKIM, DMARC or antivirus filtering anywhere. STARTTLS rows use the same
  self-signed X.509 v3 certificate. Each server is tuned per its own published performance documentation (settings
  and links in COMPETITORS.md) and may use every core.
- Versions: Haraka v4 at `4d7ee76d` (main with Levers 1–3: per-store-process sharded `blob-pack`, combined binary
  `appendRaw` RPC, and sharded supervisor FTS5 pool) running compiled `dist/*.js` (`USE_DIST=1`, zero runtime `.ts`
  stripping, matching the production Docker image), Haraka v3.4.2 (npm), Node 24.22.1 for both (container
  `node:24.22.1-bookworm-slim`); Postfix 3.8.6-1ubuntu0.1; KumoMTA 2026.09.29-b90d8bc1; Stalwart v1.2.2; Dovecot
  2.4.5; imaptest (`dovecot/imaptest`, pinned digest).

| server | syncs before 250 | workers |
| --- | --- | --- |
| Haraka v4 | yes (`queue.ini` and `store.ini` `fsync = true`, the defaults) | relay/drain/IMAP: `smtp.ini nodes=cpus` (16), IMAP 4 store processes; mailbox: `nodes=8`, 8 store processes, 8 FTS5 shards (`n8-sp8`) |
| Haraka v4, `nofsync` row | **no**: `queue.ini` and `store.ini` `fsync = false` (docs/guide, Durability) | as v4 |
| Haraka v3.4.2 | **no**: its queue cannot fsync | `nodes=cpus` (16) |
| Postfix | yes (1 fsync per message) | its default process model (one `smtpd` per connection) |
| KumoMTA | yes (LocalDisk spool, `flush = true`) | its default threads (one per core) |
| Stalwart | **no**: no documented setting, RocksDB WAL not synced | one Tokio worker per core |
| Dovecot (IMAP only) | yes (LMTP: fsync + fdatasync) | its default |

## Results

"accepted" is the SMTP acceptance rate during the 10 s load; "delivered" counts messages at the sink (relay) or in the
mailboxes, from the start of the load to the last one; CPU is per accepted (relay) or delivered (mailbox) message.

### SMTP in → spool → relay to the sink, 2 KB, 50 sessions, 100 messages per session

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v4 | 2,757 (2,681–2,768) | 2,615 (2,561–2,644) | 18.2 (18.1–18.6) | 28.5 (27.6–30.8) | 2.71 (2.71–2.73) | 1,589 (1,564–1,595) |
| haraka-v4-nofsync | 7,747 (7,734–7,803) | 7,394 (7,391–7,419) | 5.86 (5.82–5.90) | 17.9 (17.8–18.2) | 1.88 (1.88–1.89) | 1,892 (1,887–1,913) |
| haraka-v3 | 3,267 (3,103–4,058) | 3,107 (2,851–3,818) | 15.5 (12.7–16.2) | 25.5 (19.1–29.1) | 2.15 (2.12–2.28) | 2,930 (2,897–3,019) |
| postfix | 3,825 (3,794–3,835) | 3,040 (2,941–3,049) | 12.9 (12.8–12.9) | 20.2 (19.6–20.8) | 1.44 (1.41–1.48) | 214 (211–224) |
| kumomta | 1,267 (1,238–1,623) | 1,210 (1,160–1,546) | 43.6 (23.2–44.6) | 82.2 (77.2–87.6) | 2.12 (1.78–2.14) | 123 (121–124) |
| stalwart | 26,047 (23,393–27,003) | 6,265 (5,339–7,377) | 1.93 (1.85–2.17) | 3.33 (3.29–3.54) | 0.835 (0.823–0.862) | 717 (664–722) |

### The same, STARTTLS, one message per session

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v4 | 2,175 (2,157–2,199) | 2,059 (2,056–2,101) | 17.8 (17.6–17.8) | 30.1 (29.2–31.1) | 4.88 (4.86–4.92) | 1,939 (1,928–1,943) |
| haraka-v4-nofsync | 3,092 (3,083–3,096) | 2,951 (2,918–2,955) | 5.92 (5.91–5.92) | 20.1 (20.0–20.6) | 4.35 (4.35–4.36) | 1,904 (1,896–1,936) |
| haraka-v3 | 2,035 (2,006–2,071) | 1,921 (1,863–1,968) | 17.1 (16.0–17.3) | 36.5 (33.0–39.1) | 6.35 (6.24–6.78) | 1,823 (1,745–1,942) |
| postfix | 1,002 (994–1,007) | 959 (943–965) | 7.32 (7.16–7.78) | 11.3 (10.6–19.2) | 2.75 (2.61–2.85) | 182 (121–187) |
| kumomta | 1,362 (1,300–1,466) | 1,297 (1,234–1,398) | 31.2 (22.3–32.9) | 70.1 (68.1–77.8) | 3.10 (3.01–3.12) | 119 (117–122) |
| stalwart | 3,964 (3,861–3,992) | 3,775 (3,677–3,811) | 4.55 (4.52–4.66) | 9.74 (9.33–10.1) | 1.88 (1.85–1.94) | 213 (206–230) |

### Outbound drain: 20,000 queued 4 KB messages to the sink

| server | drain msg/s | drain s | inject msg/s | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 9,355 (9,246–9,602) | 2.14 (2.08–2.16) |  | 1.05 (1.04–1.06) | 1,444 (1,442–1,451) |
| haraka-v4-nofsync | 15,072 (13,459–15,420) | 1.33 (1.30–1.49) |  | 1.07 (1.06–1.12) | 1,448 (1,431–1,474) |
| haraka-v3 | 4,287 (3,714–4,975) | 4.67 (4.02–5.38) | 3,548 (3,505–3,612) | 0.846 (0.824–0.873) | 1,916 (1,890–1,958) |
| postfix | 8,734 (6,568–8,753) | 2.29 (2.29–3.04) | 3,537 (3,487–3,553) | 0.718 (0.712–0.737) | 164 (161–169) |
| kumomta | 323 (320–7,527) | 62.0 (2.66–62.6) | 2,582 (2,367–3,207) | 1.31 (0.950–1.39) | 124 (123–129) |
| stalwart | 5,353 (4,248–7,060) | 3.74 (2.83–4.71) | 32,919 (31,293–33,332) | 0.447 (0.443–0.460) | 202 (188–222) |

### SMTP in → local mailbox, 4 KB, 50 sessions, 1 account

v4: store-sqlite, sharded `blob-pack`, `appendRaw` RPC, sharded FTS5 (all defaults), `n8-sp8` (8 workers, 8 store
processes, 8 FTS5 shards), compiled `dist/*.js`.

| server | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 1,981 (1,942–2,006) | 1,655 (1,623–1,672) | 52.2 (49.3–54.4) | 2.70 (2.69–2.72) | 1,296 (1,281–1,312) |
| haraka-v4-nofsync | 9,102 (9,071–9,234) | 3,110 (3,091–3,113) | 16.4 (16.3–16.7) | 1.98 (1.96–1.98) | 2,705 (2,662–2,757) |
| stalwart | 24,134 (23,785–24,567) | 1,263 (1,257–1,473) | 3.85 (3.70–3.90) | 1.61 (1.57–1.65) | 1,508 (1,486–1,540) |

### The same, 8 accounts

| server | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 2,132 (2,074–2,203) | 1,964 (1,896–2,031) | 43.8 (39.5–58.4) | 3.15 (3.06–3.35) | 1,511 (1,383–1,598) |
| haraka-v4-nofsync | 4,316 (4,262–4,421) | 3,974 (3,925–4,028) | 26.4 (25.9–27.8) | 3.12 (3.01–3.15) | 1,629 (1,592–1,730) |
| stalwart | 10,783 (10,638–10,936) | 7,125 (7,045–7,252) | 7.38 (7.28–7.48) | 1.62 (1.60–1.66) | 780 (773–784) |

Other topologies measured on the same pair: `n4-sp4` (4 workers, 4 store processes) delivers 1,306 (1 account, 2.12 ms
CPU, 898 MB) and 1,337 msg/s (8 accounts, 2.49 ms, 890 MB) durable, and 3,150 (1 account, 1.61 ms CPU — matching
Stalwart's 1.61 ms — 1,747 MB) and 4,018 msg/s (8 accounts, 2.40 ms, 1,592 MB) with `fsync = false`. `n16-sp8` (16
workers, 8 store processes) delivers 1,768 (1 account, 3.81 ms, 2,078 MB) and 1,674 msg/s (8 accounts, 4.57 ms, 2,118
MB) durable, and 2,925 (1 account, 2.77 ms, 2,786 MB) and 4,053 msg/s (8 accounts, 3.49 ms, 3,141 MB) with
`fsync = false`.

### IMAP: imaptest stress, 10 clients, 300 s

v4: the `haraka` daemon (`@haraka/auth`, `store`, `@haraka/imap`; store-sqlite, sharded `blob-pack`, sharded FTS5), 16
workers, 4 store processes, compiled `dist/*.js`, accounts hashed with v4's default scrypt.

| server | commands/s | errors | CPU ms/command | peak MB |
| --- | --- | --- | --- | --- |
| haraka-v4 | 671 (617–675) | 0 (0–0) | 10.7 (10.6–11.6) | 2,011 (1,989–2,017) |
| dovecot | 150 (89.1–168) | 0 (0–0) | 8.88 (8.01–9.12) | 111 (110–113) |
| stalwart | 2,534 (2,459–2,607) | 192,123 (186,320–198,060) | 3.82 (3.71–3.94) | 405 (387–408) |

Stalwart's imaptest run reports ~190,000 error lines in 300 s; its commands per second are not comparable. Every server
verifies the password hash at each LOGIN, which imaptest repeats constantly: Dovecot and Stalwart Argon2id, v4 scrypt
(N = 2^15). Dovecot syncs every change (`mail_fsync = optimized`).

## Reading it

- **Haraka v4 against v3.** Like for like (no fsync, 16 workers each): relay 2.4× (7,747 vs 3,267 msg/s), STARTTLS
  1.5× (3,092 vs 2,035), drain 3.5× (15,072 vs 4,287), at lower CPU on relay (1.88 vs 2.15 ms) and STARTTLS (4.35 vs
  6.35 ms) and less memory (1.4–1.9 GB vs 1.8–2.9 GB). Even with v4's durable default, v4 beats non-syncing v3 on
  STARTTLS (2,175 vs 2,035) and drains 2.2× faster (9,355 vs 4,287), and relays at 0.84× v3's rate (2,757 vs 3,267).
- **Against Postfix** (durable): v4 drains 1.07× Postfix (9,355 vs 8,734) and takes 2.2× the STARTTLS sessions
  (2,175 vs 1,002 msg/s). Postfix relays 1.39× v4's durable rate (3,825 vs 2,757), at roughly half v4's CPU per
  message and a seventh of its memory (214 MB vs 1.59 GB).
- **Against KumoMTA** (durable): v4 relays 2.2× (2,757 vs 1,267), takes 1.6× the STARTTLS sessions (2,175 vs 1,362)
  and drains faster (KumoMTA's drain is bimodal here); KumoMTA uses less CPU per relayed message (2.1 vs 2.7 ms) and a
  thirteenth of the memory.
- **Against Stalwart** (Stalwart does not sync): on 1-account mailbox delivery, even durable v4 beats non-syncing
  Stalwart (1,655 vs 1,263 msg/s, 1.31×, using less RAM: 1,296 vs 1,508 MB); like for like (`fsync = false`), v4
  delivers 3,110 msg/s (`n8-sp8`, 2.46× Stalwart; 3,150 at `n4-sp4` at Stalwart's exact 1.61 ms/msg CPU). On 8
  accounts, like-for-like v4 delivers 3,974 msg/s (`n8-sp8`, 0.56× Stalwart's 7,125; 4,053 at `n16-sp8`, 0.57×; 4,018
  at `n4-sp4` at 2.40 ms CPU vs Stalwart's 1.62 ms), and durable v4 delivers 1,964 msg/s. On relay delivery to the
  sink, v4 without fsync delivers 7,394 msg/s (1.18× Stalwart's 6,265).
- **IMAP:** v4 sustains 671 imaptest commands/s (4.5× Dovecot's 150) with zero errors through each server's own
  daemon with hashed passwords; compiled `dist/*.js` dropped peak memory from 2,829 to 2,011 MB (−818 MB) and CPU from
  12.0 to 10.7 ms/command, against Dovecot's 8.88 ms and 111 MB. Stalwart's run is not comparable (errors).
- **Publishable:** v3 (every row), KumoMTA (relay, STARTTLS, drain), Postfix (STARTTLS, drain), Dovecot (IMAP rate),
  and Stalwart's 1-account mailbox delivery (both durable and `nofsync`) and relay delivery (`nofsync`), each with its
  CPU and memory columns. Not in v4's favour: Postfix's durable relay rate, every memory and CPU comparison with
  Postfix, KumoMTA and Dovecot, Stalwart's 8-account mailbox rate, and Stalwart's SMTP acceptance rate and memory.

## Caveats (what favours whom)

- **Durability differs.** Stalwart (no documented setting; its RocksDB WAL is written without a sync) and Haraka v3
  (its queue never fsyncs) acknowledge mail before it is on disk. On gp3 a sync costs about a millisecond, so every
  relay and mailbox row favours them against Postfix, KumoMTA, Dovecot and Haraka v4. The `haraka-v4-nofsync` rows
  use v4's `queue.ini` and `store.ini` `fsync = false` settings (docs/guide, Durability: a power loss can lose
  accepted mail, a process crash cannot).
- **Separate runs on separate instance pairs.** The competitor rows (5 repetitions) and the v4 run (3 repetitions) ran
  on different c7i.4xlarge pairs in the same AZ; the same server varied by up to a few per cent between such runs.
- **Logging differs.** Haraka v3 and v4 log at `warn`; Postfix, Stalwart and Dovecot log every message at their
  defaults; KumoMTA writes no delivery logs. This favours Haraka and KumoMTA. (v4 at `info`: +3–10 % CPU per message,
  RESULTS.md.)
- **v4's outbound drain starts from a pre-filled queue** (no `hold` that works with workers); the others are filled
  over SMTP while held. `drain_s` counts from the first delivery for every server; the `inject` metric is missing for
  v4.
- **Password hashing differs:** v4 scrypt (N = 2^15, its default), Dovecot and Stalwart Argon2id with their defaults.
- Full-text indexing is on in Stalwart, Dovecot and v4 (FTS5) in the mailbox and IMAP rows.
- KumoMTA relays a multi-recipient message as one delivery per recipient; every bench message has one recipient.
- The relays deliver to the sink in cleartext; the TLS rows measure inbound STARTTLS only.
- One instance type, network storage (gp3). Local NVMe, more cores or another CPU would move the numbers, and not
  equally for every server.
- The load generator is Node (`bench/smtpgen`): it can limit the fastest servers. Its own CPU is on the other box.

## Spend

Eleven runs on EC2 so far, 2 × c7i.4xlarge each (USD 0.714/h): USD 12.30 in all, plus a few cents of gp3; the latest,
hv4b-20261202T221308Z, 55 minutes, USD 1.30. Every instance, volume, security group, placement group and key pair was
deleted; `describe-instances` and `describe-volumes` with tag `Project=haraka-v4-bench` returned none after each run.

## Re-run

```sh
AWS_PROFILE=… AWS_REGION=… BENCH_STEPS=compare bench/ec2/run.sh
# one compare.sh run per line of BENCH_COMPARE_ENV, LABEL to tell settings apart, e.g.:
#   USE_DIST=1 REPS=3 SERVERS='haraka-v4 haraka-v4-nofsync' ROWS='relay-2k-c50 relay-2k-1msg-starttls-c50 outbound-drain' HARAKA_NODES=cpus
#   USE_DIST=1 REPS=3 SERVERS='haraka-v4 haraka-v4-nofsync' ROWS='mailbox-1 mailbox-8' HARAKA_NODES=8 STORE_PROCESSES=8 LABEL=-n8-sp8
#   USE_DIST=1 REPS=3 SERVERS='haraka-v4 haraka-v4-nofsync' ROWS='mailbox-1 mailbox-8' HARAKA_NODES=16 STORE_PROCESSES=8 LABEL=-n16-sp8
#   USE_DIST=1 REPS=3 SERVERS='haraka-v4 haraka-v4-nofsync' ROWS='mailbox-1 mailbox-8' HARAKA_NODES=4 STORE_PROCESSES=4 LABEL=-n4-sp4
#   USE_DIST=1 REPS=3 SERVERS='haraka-v4' ROWS='imap-stress' HARAKA_NODES=cpus STORE_PROCESSES=4 LABEL=-n16-dist
```

Raw samples: [results/ec2-compare/](results/ec2-compare/) (`samples-<run>.jsonl`).
