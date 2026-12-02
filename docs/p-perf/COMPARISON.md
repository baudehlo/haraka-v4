# Haraka v4 compared: Haraka v3, Postfix, KumoMTA, Stalwart, Dovecot (EC2, Linux)

For Matt's information. Every server ran black box (its official container or distribution package, its own
documentation for configuration and tuning); no source of an AGPL/GPL/EPL server was read. Configs, scripts and every
setting with its documentation link: [bench/ec2/](../../bench/ec2/) and
[bench/ec2/COMPETITORS.md](../../bench/ec2/COMPETITORS.md).

## Method

- Hardware: two c7i.4xlarge (Intel Xeon Platinum 8488C, 16 vCPU, 32 GiB, non-burstable) in one cluster placement
  group in us-east-2a; Ubuntu 24.04, kernel 7.0.0-1018-aws; each with a 100 GB gp3 data volume (6,000 IOPS, 400 MB/s,
  ext4, `noatime`). One box runs the server under test, the other the load generator, the SMTP sink and imaptest.
- One server at a time, a fresh server and data directory per run, 5 repetitions with the server order rotated each
  repetition; median and min–max.
- The same load generator (`bench/smtpgen`, Node) and the same messages for every server; every message has its own
  Message-ID. Relays deliver to one sink on the load generator (the v4 SMTP engine, PIPELINING, no TLS).
- CPU: the server container's cgroup `cpu.stat usage_usec` (every process of the server, exited ones too). Memory:
  peak cgroup `anon` bytes sampled every 0.5 s.
- Durability: every server syncs accepted mail before its 250, as its documentation describes, except where noted
  (table below, checked with strace). No spam, DKIM, DMARC or antivirus filtering anywhere. STARTTLS rows use the same
  self-signed X.509 v3 certificate. Each server is tuned per its own published performance documentation (settings
  and links in COMPETITORS.md) and may use every core.
- Versions: Haraka v4 at aac564a (branch p-perf; the mailbox and IMAP rows at 034c4da), Haraka v3.4.2 (npm), Node 24.22.1 for both (container
  `node:24.22.1-bookworm-slim`); Postfix 3.8.6-1ubuntu0.1; KumoMTA 2026.09.29-b90d8bc1; Stalwart v1.2.2; Dovecot
  2.4.5; imaptest (`dovecot/imaptest`, pinned digest).

| server | syncs before 250 | workers |
| --- | --- | --- |
| Haraka v4 | yes (FS queue fsync, `queue.ini fsync=true`, the default) | relay and IMAP rows: `smtp.ini nodes=cpus` (16); mailbox rows: `nodes=4` with 4 store processes, the fastest of the settings measured (below) |
| Haraka v4, `nofsync` row | **no** (`queue.ini fsync=false`): like for like with v3; not a product setting | as v4 |
| Haraka v3.4.2 | **no**: its queue cannot fsync | `nodes=cpus` (16) |
| Postfix | yes (1 fsync per message) | its default process model (one `smtpd` per connection) |
| KumoMTA | yes (LocalDisk spool, `flush = true`) | its default threads (one per core) |
| Stalwart | **no**: no documented setting, RocksDB WAL not synced | one Tokio worker per core |
| Dovecot (IMAP only) | yes (LMTP: fsync + fdatasync) | its default |


## Results

Run hv4b-20261202T003446Z (2026-12-02 00:38–03:28 UTC, Haraka v4 at aac564a), 5 repetitions, median (min–max).
"accepted" is the SMTP acceptance rate during the 10 s load; "delivered" counts messages at the sink (relay) or in
the mailboxes, from the start of the load to the last one; CPU is per accepted message.

### SMTP in → spool → relay to the sink, 2 KB, 50 sessions, 100 messages per session

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v3 | 3,267 (3,103–4,058) | 3,107 (2,851–3,818) | 15.50 (12.75–16.20) | 25.53 (19.11–29.14) | 2.15 (2.12–2.28) | 2,930 (2,897–3,019) |
| haraka-v4 | 1,299 (1,255–1,327) | 1,234 (1,192–1,257) | 39.34 (38.43–40.76) | 62.87 (60.74–71.06) | 6.33 (6.21–6.53) | 3,727 (3,695–3,746) |
| haraka-v4-nofsync | 4,838 (2,937–4,951) | 4,565 (657–4,725) | 9.65 (9.47–12.28) | 28.38 (26.80–70.30) | 3.02 (2.94–22.00) | 4,121 (4,086–5,087) |
| postfix | 3,825 (3,794–3,835) | 3,040 (2,941–3,049) | 12.85 (12.83–12.88) | 20.20 (19.60–20.76) | 1.44 (1.41–1.48) | 214 (211–224) |
| kumomta | 1,267 (1,238–1,623) | 1,210 (1,160–1,546) | 43.60 (23.24–44.65) | 82.18 (77.19–87.61) | 2.12 (1.78–2.14) | 123 (121–124) |
| stalwart | 26,047 (23,393–27,003) | 6,265 (5,339–7,377) | 1.93 (1.85–2.17) | 3.33 (3.29–3.54) | 0.835 (0.823–0.862) | 717 (664–722) |

### The same, STARTTLS, one message per session

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v3 | 2,035 (2,006–2,071) | 1,921 (1,863–1,968) | 17.10 (15.97–17.27) | 36.51 (32.95–39.12) | 6.35 (6.24–6.78) | 1,823 (1,745–1,942) |
| haraka-v4 | 1,080 (1,053–1,095) | 1,019 (1,001–1,043) | 40.36 (39.71–42.03) | 66.68 (65.24–68.42) | 9.75 (9.59–10.04) | 3,929 (3,909–3,948) |
| haraka-v4-nofsync | 1,652 (1,634–1,700) | 1,573 (1,549–1,624) | 12.19 (11.91–12.42) | 33.86 (33.12–35.52) | 8.17 (7.92–8.23) | 4,073 (4,039–4,109) |
| postfix | 1,002 (994–1,007) | 959 (943–965) | 7.32 (7.16–7.78) | 11.30 (10.60–19.24) | 2.75 (2.61–2.85) | 182 (121–187) |
| kumomta | 1,362 (1,300–1,466) | 1,297 (1,234–1,398) | 31.19 (22.27–32.91) | 70.09 (68.15–77.84) | 3.10 (3.01–3.12) | 119 (117–122) |
| stalwart | 3,964 (3,861–3,992) | 3,775 (3,677–3,811) | 4.55 (4.52–4.66) | 9.74 (9.33–10.15) | 1.88 (1.85–1.94) | 213 (206–230) |

### Outbound drain: 20,000 queued 4 KB messages to the sink

| server | drain msg/s | drain s | inject msg/s | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v3 | 4,287 (3,714–4,975) | 4.67 (4.02–5.38) | 3,548 (3,505–3,612) | 0.846 (0.824–0.873) | 1,916 (1,890–1,958) |
| haraka-v4 | 686 (658–711) | 29.16 (28.11–30.41) |  | 21.31 (21.19–21.51) | 8,815 (8,743–8,880) |
| haraka-v4-nofsync | 834 (810–870) | 23.97 (22.99–24.70) |  | 18.70 (18.16–18.84) | 8,745 (8,649–8,798) |
| postfix | 8,734 (6,568–8,753) | 2.29 (2.29–3.04) | 3,537 (3,487–3,553) | 0.718 (0.712–0.737) | 164 (161–169) |
| kumomta | 323 (320–7,527) | 61.99 (2.66–62.56) | 2,582 (2,367–3,207) | 1.31 (0.950–1.39) | 124 (123–129) |
| stalwart | 5,353 (4,248–7,060) | 3.74 (2.83–4.71) | 32,919 (31,293–33,332) | 0.447 (0.443–0.460) | 202 (188–222) |

### SMTP in → local mailbox, 4 KB, 50 sessions; 1 account and 8 accounts

v4: run hv4b-20261202T052246Z (v4 at 034c4da), `nodes=4`, 4 store processes, FTS5 (`search = fts5`, the default);
Stalwart: run hv4b-20261202T003446Z.

| server | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 872 (867–879) | 804 (796–809) | 88.0 (86.4–92.7) | 3.80 (3.78–3.86) | 1,456 (1,446–1,473) |
| stalwart | 24,134 (23,785–24,567) | 1,263 (1,257–1,473) | 3.85 (3.70–3.90) | 1.61 (1.57–1.65) | 1,508 (1,486–1,540) |

| server | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 1,004 (856–1,026) | 922 (750–944) | 108 (105–133) | 4.96 (4.94–4.98) | 1,441 (1,427–1,449) |
| stalwart | 10,783 (10,638–10,936) | 7,125 (7,045–7,252) | 7.38 (7.28–7.48) | 1.62 (1.60–1.66) | 780 (773–784) |

### IMAP: imaptest stress, 10 clients, 300 s

v4: run hv4b-20261202T052246Z, the `haraka` daemon (`@haraka/auth`, `store`, `@haraka/imap`; store-sqlite, blob-pack,
FTS5), `nodes=cpus`, the accounts' passwords stored with v4's default scrypt hash; Dovecot and Stalwart: run
hv4b-20261202T003446Z.

| server | commands/s | errors | CPU ms/command | peak MB |
| --- | --- | --- | --- | --- |
| haraka-v4 | 739 (738–740) | 1 (1–1) | 10.86 (10.85–10.87) | 2,844 (2,823–2,864) |
| dovecot | 150 (89.11–168) | 0.000 (0.000–0.000) | 8.88 (8.01–9.12) | 111 (110–113) |
| stalwart | 2,534 (2,459–2,607) | 192,123 (186,320–198,060) | 3.82 (3.71–3.94) | 405 (387–408) |

Stalwart's imaptest run reports ~190,000 error lines in 300 s; its commands per second are not comparable. v4's one
error per run is imaptest's "\Recent flag in multiple sessions": with workers, two sessions on different workers both
report a new message as `\Recent` (RFC 3501 allows one); one v4 process has none (below). Every server verifies the
password hash at each LOGIN, which imaptest repeats constantly: Dovecot and Stalwart Argon2id, v4 scrypt (N = 2^15).
Dovecot syncs every change (`mail_fsync = optimized`).

### v4 settings measured for these rows (run hv4b-20261202T052246Z, 3–5 repetitions)

| v4 setting | mailbox, 1 account: delivered msg/s | CPU ms/msg | peak MB | 8 accounts: delivered msg/s | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| `nodes=4`, 4 store processes | 804 (796–809) | 3.80 | 1,456 | 922 (750–944) | 4.96 | 1,441 |
| `nodes=8`, 4 store processes | 694 (688–707) | 5.85 | 2,324 | 541 (470–816) | 7.61 | 2,087 |
| `nodes=16`, 4 store processes | 518 (510–532) | 9.75 | 3,519 | 645 (558–714) | 11.12 | 3,265 |
| `nodes=16`, 8 store processes | 515 (501–525) | 9.71 | 3,755 | 711 (675–726) | 10.54 | 3,295 |
| `nodes=16`, 4 store processes, `search = none` | 782 (775–826) | 5.32 | 1,954 | 720 (676–910) | 6.19 | 1,877 |
| one process (`nodes=0`), 2 store processes | 337 (337–341) | 2.37 | 534 | 338 (288–354) | 2.89 | 571 |

| v4 setting | IMAP commands/s | errors | CPU ms/command | peak MB |
| --- | --- | --- | --- | --- |
| `nodes=16` | 739 (738–740) | 1 (1–1) | 10.86 | 2,844 |
| one process (`nodes=0`) | 466 (465–467) | 0 | 8.61 | 765 |

More workers cost more CPU per message in the mailbox path: 2.4 ms with one process, 3.8 with 4 workers, 9.8 with 16.
Each worker runs its own FTS5 index process (`search = fts5`), all writing one index: at 16 workers that is 4.4 ms of
the 9.8 (the `search = none` row). The rest grows with the number of processes committing to the same store
processes, blob catalog and queue directory in smaller groups (RESULTS.md, Findings). With 4 workers the mailbox rows
are 2.4–2.7× one process.

## Haraka v4 with one process, and with the queue fixes

The relay rows above ran both Haraka versions with `nodes=cpus` (16 workers). With workers, v4's FS queue is shared
through a directory every worker indexes and races over; in that run a lost race cost a full directory scan
(docs/p-perf/RESULTS.md, P15). Three further runs isolate it.

**One process each** (`nodes=0`, run hv4b-20261202T033114Z, v4 at 3980481, 3 repetitions):

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v3 | 767 (744–777) | 721 (699–734) | 65.10 (64.60–67.17) | 105 (101–114) | 0.807 (0.778–0.809) | 228 (226–228) |
| haraka-v4 | 604 (573–621) | 577 (543–589) | 86.19 (83.27–89.72) | 113 (110–115) | 0.777 (0.717–0.804) | 266 (260–269) |
| haraka-v4-nofsync | 2,313 (2,240–2,333) | 2,203 (2,136–2,208) | 21.38 (21.10–22.15) | 32.38 (30.74–35.64) | 0.629 (0.619–0.653) | 478 (474–498) |

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v3 | 367 (367–379) | 350 (349–362) | 27.84 (27.49–28.14) | 40.18 (39.65–66.60) | 3.48 (3.00–3.54) | 119 (119–210) |
| haraka-v4 | 439 (431–468) | 408 (386–447) | 37.78 (37.03–38.84) | 83.52 (79.96–91.63) | 2.60 (2.46–2.61) | 296 (268–311) |
| haraka-v4-nofsync | 393 (380–419) | 376 (363–401) | 19.04 (18.48–19.47) | 28.23 (28.11–28.95) | 3.02 (2.84–3.41) | 243 (239–309) |

| server | drain msg/s | drain s | inject msg/s | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v3 | 1,044 (1,036–1,048) | 19.16 (19.08–19.31) | 723 (721–725) | 0.337 (0.335–0.390) | 295 (293–301) |
| haraka-v4 | 2,955 (2,877–2,974) | 6.77 (6.72–6.95) |  | 0.640 (0.635–0.662) | 292 (290–296) |
| haraka-v4-nofsync | 4,269 (4,266–4,369) | 4.68 (4.58–4.69) |  | 0.669 (0.661–0.673) | 296 (292–297) |

**16 workers after the shared-queue fix** (P15; run hv4b-20261202T035253Z, v4 at 1a6e7c5, 3 repetitions):

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v4 | 1,483 (1,456–1,510) | 1,418 (1,385–1,441) | 34.62 (33.79–34.86) | 53.62 (53.42–57.08) | 6.02 (5.97–6.25) | 3,630 (3,560–3,698) |
| haraka-v4-nofsync | 4,586 (4,484–4,678) | 4,384 (4,238–4,465) | 10.05 (10.00–10.11) | 30.18 (28.34–33.48) | 3.15 (3.12–3.25) | 4,178 (4,114–4,189) |

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v4 | 1,179 (1,175–1,182) | 1,119 (1,118–1,122) | 35.92 (35.87–36.19) | 60.67 (59.90–60.79) | 9.58 (9.58–9.82) | 3,922 (3,901–3,934) |
| haraka-v4-nofsync | 1,602 (1,590–1,614) | 1,522 (1,503–1,533) | 12.55 (12.48–12.82) | 35.64 (34.73–36.91) | 8.42 (8.39–8.50) | 4,053 (4,051–4,096) |

| server | drain msg/s | drain s | inject msg/s | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 2,007 (2,006–2,014) | 9.96 (9.93–9.97) |  | 7.65 (7.60–7.68) | 4,863 (4,826–4,888) |
| haraka-v4-nofsync | 2,146 (2,134–2,156) | 9.32 (9.28–9.37) |  | 8.26 (8.14–8.29) | 4,921 (4,851–4,930) |

The fix took the 16-worker drain from 686 to 2,007 msg/s (CPU 21.3 → 7.7 ms per message, memory 8.8 → 4.9 GB) and
the relay rows up 9–14 %. Workers still cost more than they give: each of the 16 indexes every queue file (memory and
CPU grow with the worker count), and the drain is faster with one process (2,955 msg/s) than with 16.

**16 workers with a queue partition per worker** (x-workers XW7 plus P15, on main; run hv4b-20261202T042105Z, v4 at
2abaa85, 3 repetitions):

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v4 | 2,731 (2,709–2,735) | 2,607 (2,574–2,611) | 18.23 (18.21–18.27) | 29.44 (28.95–31.16) | 2.75 (2.73–2.76) | 3,696 (3,669–3,701) |
| haraka-v4-nofsync | 7,738 (7,708–7,819) | 7,393 (7,328–7,445) | 5.72 (5.71–5.77) | 18.65 (18.41–19.59) | 1.89 (1.87–1.89) | 4,134 (4,121–4,145) |

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v4 | 2,106 (2,080–2,112) | 2,012 (1,986–2,017) | 18.23 (18.17–18.50) | 33.11 (31.92–33.45) | 5.07 (5.05–5.25) | 4,058 (3,974–4,065) |
| haraka-v4-nofsync | 2,937 (2,933–2,985) | 2,805 (2,773–2,837) | 6.03 (5.99–6.06) | 23.07 (22.39–23.98) | 4.64 (4.53–4.65) | 4,056 (4,042–4,057) |

| server | drain msg/s | drain s | inject msg/s | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 8,666 (8,551–8,807) | 2.31 (2.27–2.34) |  | 1.16 (1.14–1.16) | 3,191 (3,126–3,195) |
| haraka-v4-nofsync | 14,174 (13,175–14,925) | 1.41 (1.34–1.52) |  | 1.17 (1.15–1.34) | 3,138 (3,093–3,303) |

With each worker owning a partition of the queue, the 16-worker rows scale: relay 1,483 → 2,731 msg/s (durable),
STARTTLS 1,179 → 2,106, drain 2,007 → 8,666, CPU per relayed message 6.0 → 2.75 ms. Memory stays at 3–4 GB (16
workers of ~230 MB each).

## Reading it (with the partitioned queue, the current main)

- **Haraka v4 against v3.** Like for like (no fsync, 16 workers each): relay 2.4× (7,738 vs 3,267 msg/s), STARTTLS
  1.4× (2,937 vs 2,035), drain 3.3× (14,174 vs 4,287). With v4's durable default it is still ahead in STARTTLS (2,106)
  and drain (8,666 vs 4,287) and at 0.84× v3's relay rate (2,731 vs 3,267), while v3 writes nothing durably. One
  process each: relay 3.0×, drain 2.8–4.1×. v4 uses more memory with 16 workers (3.7 GB vs 2.9 GB).
- **Against Postfix** (durable): Postfix relays 1.4× v4's durable rate (3,825 vs 2,731), drains at the same rate
  (8,734 vs 8,666) and uses a fraction of the memory (214 MB vs 3.7 GB). v4 is ahead in STARTTLS sessions (2,106 vs
  1,002 msg/s).
- **Against KumoMTA** (durable): v4 relays 2.2× (2,731 vs 1,267), takes 1.5× the STARTTLS sessions (2,106 vs 1,362)
  and drains faster (KumoMTA's drain is bimodal here); KumoMTA uses less CPU per relayed message (2.1 vs 2.75 ms) and
  a fraction of the memory.
- **Against Stalwart** (mailbox; Stalwart does not sync): Stalwart accepts 24,134 (1 account) and 10,783 (8
  accounts) msg/s and delivers 1,263 and 7,125 mailbox messages per second; v4 (4 workers, durable) accepts 872 and
  1,004 and delivers 804 and 922, at 2.4–3.1× Stalwart's CPU per message and 1.0–1.8× its peak memory. Its relay
  delivers 6,265 msg/s to the sink, v4 without fsync 7,393.
- **IMAP:** through the daemon with password hashing, v4 sustains 739 imaptest commands/s with 16 workers (one
  `\Recent` error per run) and 466 with one process (no errors); Dovecot 150. v4 uses more CPU per command (10.9 vs
  8.9 ms) and 2.8 GB against Dovecot's 111 MB. Stalwart's run is not comparable (errors).
- **Publishable?** Against v3 and KumoMTA, yes, in every relay, STARTTLS and drain row, and against Postfix in STARTTLS
  and drain (a tie); not against Postfix's durable relay rate, nor in memory. The mailbox rows are now like for like in
  method (every core, full-text indexing, the same load) except durability, which favours Stalwart; Stalwart leads
  them. The IMAP row against Dovecot is like for like in method (the daemon, hashed passwords, every core); with
  workers it has one conformance error per run until the `\Recent` bug is fixed, so the one-process row (466
  commands/s, no errors) is the clean one to quote.

## Caveats (what favours whom)

- **Durability differs.** Stalwart (no documented setting; its RocksDB WAL is written without a sync) and Haraka v3
  (its queue never fsyncs) acknowledge mail before it is on disk. On gp3, a sync costs about a millisecond, so every
  relay and mailbox row favours them against Postfix, KumoMTA, Dovecot and Haraka v4. The `haraka-v4-nofsync` row shows
  v4 under v3's rules; it is not a product setting.
- **Logging differs.** Haraka v3 and v4 log at `warn`; Postfix, Stalwart and Dovecot log every message at their
  defaults; KumoMTA writes no delivery logs. This favours Haraka and KumoMTA. (v4 at `info`: +3–10 % CPU per message,
  RESULTS.md.)
- **v4's mailbox rows use 4 workers** (`nodes=4`, 4 store processes): with 8 or 16 they were slower (the settings
  table). Each worker runs its own FTS5 index process, all writing one index.
- **v4's outbound drain starts from a pre-filled queue** (no `hold` that works with workers); the others are filled
  over SMTP while held. `drain_s` counts from the first delivery for every server, so the start-up does not count; the
  `inject` metric is missing for v4.
- **Password hashing differs:** v4 scrypt (N = 2^15, `auth.ini scrypt_cost` 15, its default), Dovecot and Stalwart
  Argon2id with their defaults; all three verify the hash at every LOGIN, and imaptest logs in and out continuously,
  so the hash's cost is part of every IMAP row.
- **Memory:** the relay, STARTTLS and drain rows ran before P17–P19 (DECISIONS.md: young-generation cap for workers,
  outbound deadline timers, mailauth loaded on demand); in a Linux container they cut a relay worker's peak from
  ~230 MB to ~105 MB (RESULTS.md, Memory). The mailbox and IMAP rows include them.
- Full-text indexing is on in Stalwart, Dovecot and v4 (FTS5) in the mailbox and IMAP rows.
- KumoMTA relays a multi-recipient message as one delivery per recipient; every bench message has one recipient.
- The relays deliver to the sink in cleartext; the TLS rows measure inbound STARTTLS only.
- One instance type, network storage (gp3). Local NVMe, more cores or another CPU would move the numbers, and not
  equally for every server.
- The load generator is Node (`bench/smtpgen`): it can limit the fastest servers. Its own CPU is on the other box.

## Spend

Eight runs, 2 × c7i.4xlarge each (USD 0.714/h): USD 0.23 (aborted, a user-data bug), 1.14 (the suite), 4.16 (this
comparison), 0.78, 0.64 and 0.61 (the Haraka runs above), 0.19 (hv4b-20261202T050639Z: stopped after its first
setting by a run.sh bug, now fixed) and 1.40 (hv4b-20261202T052246Z, the mailbox and IMAP rows); USD 9.15 in all, plus
a few cents of gp3. Every instance, volume, security group, placement group and key pair was deleted;
`describe-instances` with tag `Project=haraka-v4-bench` returned none after each run.

## Re-run

```sh
AWS_PROFILE=… AWS_REGION=… BENCH_STEPS=compare bench/ec2/run.sh
# one server or row: BENCH_COMPARE_ENV="SERVERS='haraka-v4' ROWS='relay-2k-c50' REPS=3 HARAKA_NODES=0"
# several settings in one run: one line each, with LABEL (the mailbox and IMAP rows above):
#   SERVERS=haraka-v4 ROWS='mailbox-1 mailbox-8' HARAKA_NODES=4 STORE_PROCESSES=4 LABEL=-n4-sp4
#   SERVERS=haraka-v4 ROWS=imap-stress HARAKA_NODES=cpus STORE_PROCESSES=4 LABEL=-n16
```

Raw samples: [results/ec2-compare/](results/ec2-compare/) (`samples-<run>.jsonl`).
