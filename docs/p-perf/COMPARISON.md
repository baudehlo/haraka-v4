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
  hv4b-20261202T003446Z (2026-12-02 00:38–03:28 UTC), 5 repetitions with the server order rotated. Haraka v4: runs
  hv4b-20261202T131737Z (13:17–14:05 UTC) and hv4b-20261202T173952Z (17:39–18:09 UTC, `haraka-v4-nofsync` mailbox rows
  and relay check), 3 repetitions each, on new pairs of the same instance type.
- The same load generator (`bench/smtpgen`, Node) and the same messages for every server; every message has its own
  Message-ID. Relays deliver to one sink on the load generator (the v4 SMTP engine, PIPELINING, no TLS).
- CPU: the server container's cgroup `cpu.stat usage_usec` (every process of the server, exited ones too). Memory:
  peak cgroup `anon` bytes sampled every 0.5 s.
- Durability: every server syncs accepted mail before its 250, as its documentation describes, except where noted
  (table below, checked with strace). No spam, DKIM, DMARC or antivirus filtering anywhere. STARTTLS rows use the same
  self-signed X.509 v3 certificate. Each server is tuned per its own published performance documentation (settings
  and links in COMPETITORS.md) and may use every core.
- Versions: Haraka v4 at 7af3e79 (and b1a568e for the `haraka-v4-nofsync` mailbox rows; main with every fix of
  2026-12-02), Haraka v3.4.2 (npm), Node 24.22.1 for both (container `node:24.22.1-bookworm-slim`); Postfix
  3.8.6-1ubuntu0.1; KumoMTA 2026.09.29-b90d8bc1; Stalwart v1.2.2; Dovecot 2.4.5; imaptest (`dovecot/imaptest`, pinned
  digest).

| server | syncs before 250 | workers |
| --- | --- | --- |
| Haraka v4 | yes (`queue.ini` and `store.ini` `fsync = true`, the defaults) | `smtp.ini nodes=cpus` (16); mailbox and IMAP: 4 store processes |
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
| haraka-v4 | 2,436 (2,386–2,488) | 2,285 (2,275–2,344) | 20.8 (20.5–21.3) | 32.8 (31.8–33.7) | 3.17 (3.12–3.18) | 1,787 (1,740–1,816) |
| haraka-v4-nofsync | 7,031 (6,949–7,064) | 6,700 (6,614–6,731) | 6.39 (6.29–6.65) | 19.4 (19.0–20.8) | 2.10 (2.09–2.10) | 2,084 (2,083–2,171) |
| haraka-v3 | 3,267 (3,103–4,058) | 3,107 (2,851–3,818) | 15.5 (12.7–16.2) | 25.5 (19.1–29.1) | 2.15 (2.12–2.28) | 2,930 (2,897–3,019) |
| postfix | 3,825 (3,794–3,835) | 3,040 (2,941–3,049) | 12.9 (12.8–12.9) | 20.2 (19.6–20.8) | 1.44 (1.41–1.48) | 214 (211–224) |
| kumomta | 1,267 (1,238–1,623) | 1,210 (1,160–1,546) | 43.6 (23.2–44.6) | 82.2 (77.2–87.6) | 2.12 (1.78–2.14) | 123 (121–124) |
| stalwart | 26,047 (23,393–27,003) | 6,265 (5,339–7,377) | 1.93 (1.85–2.17) | 3.33 (3.29–3.54) | 0.835 (0.823–0.862) | 717 (664–722) |

### The same, STARTTLS, one message per session

| server | accepted msg/s | delivered msg/s | p50 ms | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- | --- |
| haraka-v4 | 1,845 (1,823–1,873) | 1,754 (1,736–1,771) | 20.1 (20.0–20.8) | 35.9 (34.7–38.6) | 6.11 (6.09–6.22) | 1,915 (1,903–1,956) |
| haraka-v4-nofsync | 2,563 (2,555–2,570) | 2,446 (2,432–2,448) | 7.05 (7.03–7.17) | 24.9 (23.8–25.8) | 5.46 (5.44–5.48) | 1,997 (1,978–2,044) |
| haraka-v3 | 2,035 (2,006–2,071) | 1,921 (1,863–1,968) | 17.1 (16.0–17.3) | 36.5 (33.0–39.1) | 6.35 (6.24–6.78) | 1,823 (1,745–1,942) |
| postfix | 1,002 (994–1,007) | 959 (943–965) | 7.32 (7.16–7.78) | 11.3 (10.6–19.2) | 2.75 (2.61–2.85) | 182 (121–187) |
| kumomta | 1,362 (1,300–1,466) | 1,297 (1,234–1,398) | 31.2 (22.3–32.9) | 70.1 (68.1–77.8) | 3.10 (3.01–3.12) | 119 (117–122) |
| stalwart | 3,964 (3,861–3,992) | 3,775 (3,677–3,811) | 4.55 (4.52–4.66) | 9.74 (9.33–10.1) | 1.88 (1.85–1.94) | 213 (206–230) |

### Outbound drain: 20,000 queued 4 KB messages to the sink

| server | drain msg/s | drain s | inject msg/s | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 8,071 (7,971–8,471) | 2.48 (2.36–2.51) |  | 1.27 (1.26–1.27) | 1,781 (1,772–1,796) |
| haraka-v4-nofsync | 11,561 (11,396–11,772) | 1.73 (1.70–1.75) |  | 1.34 (1.33–1.37) | 1,767 (1,762–1,799) |
| haraka-v3 | 4,287 (3,714–4,975) | 4.67 (4.02–5.38) | 3,548 (3,505–3,612) | 0.846 (0.824–0.873) | 1,916 (1,890–1,958) |
| postfix | 8,734 (6,568–8,753) | 2.29 (2.29–3.04) | 3,537 (3,487–3,553) | 0.718 (0.712–0.737) | 164 (161–169) |
| kumomta | 323 (320–7,527) | 62.0 (2.66–62.6) | 2,582 (2,367–3,207) | 1.31 (0.950–1.39) | 124 (123–129) |
| stalwart | 5,353 (4,248–7,060) | 3.74 (2.83–4.71) | 32,919 (31,293–33,332) | 0.447 (0.443–0.460) | 202 (188–222) |

### SMTP in → local mailbox, 4 KB, 50 sessions, 1 account

v4: store-sqlite, blob-pack, FTS5 (the defaults), 16 workers sharing 4 store processes.

| server | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 890 (888–898) | 818 (817–826) | 86.9 (86.2–87.8) | 7.04 (6.87–7.09) | 2,175 (2,171–2,177) |
| haraka-v4-nofsync | 1,615 (1,582–1,618) | 1,462 (1,443–1,476) | 66.1 (63.8–70.5) | 7.38 (7.16–7.38) | 2,413 (2,408–2,474) |
| stalwart | 24,134 (23,785–24,567) | 1,263 (1,257–1,473) | 3.85 (3.70–3.90) | 1.61 (1.57–1.65) | 1,508 (1,486–1,540) |

### The same, 8 accounts

| server | accepted msg/s | delivered msg/s | p99 ms | CPU ms/msg | peak MB |
| --- | --- | --- | --- | --- | --- |
| haraka-v4 | 1,168 (568–1,176) | 1,073 (517–1,083) | 86.0 (83.6–188) | 7.77 (7.64–8.54) | 2,251 (1,998–2,267) |
| haraka-v4-nofsync | 1,826 (1,772–1,832) | 1,661 (1,617–1,670) | 62.2 (61.2–65.8) | 8.20 (8.14–8.61) | 2,386 (2,380–2,401) |
| stalwart | 10,783 (10,638–10,936) | 7,125 (7,045–7,252) | 7.38 (7.28–7.48) | 1.62 (1.60–1.66) | 780 (773–784) |

With 4 or 8 workers durable v4 delivers about the same (844 and 877 msg/s for 1 account, 995 and 987 for 8) at less CPU
per message (3.4 and 4.8 ms for 1 account against 7.0 with 16) and less memory (1.3 and 1.4 GB). With `fsync = false`
and 4 workers (4 store processes), v4 delivers faster still — 1,902 msg/s for 1 account (3.20 ms CPU, 1,582 MB) and
1,694 msg/s for 8 accounts (4.05 ms CPU, 1,462 MB) — because 4 workers contend less on the catalog and store processes.

### IMAP: imaptest stress, 10 clients, 300 s

v4: the `haraka` daemon (`@haraka/auth`, `store`, `@haraka/imap`; store-sqlite, blob-pack, FTS5), 16 workers, the
accounts' passwords stored with v4's default scrypt hash.

| server | commands/s | errors | CPU ms/command | peak MB |
| --- | --- | --- | --- | --- |
| haraka-v4 | 673 (672–676) | 0 (0–0) | 12.0 (12.0–12.1) | 2,829 (2,803–2,832) |
| dovecot | 150 (89.1–168) | 0 (0–0) | 8.88 (8.01–9.12) | 111 (110–113) |
| stalwart | 2,534 (2,459–2,607) | 192,123 (186,320–198,060) | 3.82 (3.71–3.94) | 405 (387–408) |

Stalwart's imaptest run reports ~190,000 error lines in 300 s; its commands per second are not comparable. Every server
verifies the password hash at each LOGIN, which imaptest repeats constantly: Dovecot and Stalwart Argon2id, v4 scrypt
(N = 2^15). Dovecot syncs every change (`mail_fsync = optimized`).

## Reading it

- **Haraka v4 against v3.** Like for like (no fsync, 16 workers each): relay 2.2× (7,031 vs 3,267 msg/s), STARTTLS
  1.3× (2,563 vs 2,035), drain 2.7× (11,561 vs 4,287). With v4's durable default, v4 drains 1.9× v3 (8,071) and
  relays at 0.75× v3's rate (2,436 vs 3,267) and 0.91× in STARTTLS (1,845 vs 2,035), while v3 writes nothing durably.
  Memory: 1.8–2.1 GB against v3's 1.8–2.9 GB.
- **Against Postfix** (durable): Postfix relays 1.6× v4's durable rate (3,825 vs 2,436) and drains 1.08× (8,734 vs
  8,071), at less than half v4's CPU per message and an eighth of its memory (214 MB vs 1.8 GB). v4 takes 1.8×
  the STARTTLS sessions (1,845 vs 1,002 msg/s).
- **Against KumoMTA** (durable): v4 relays 1.9× (2,436 vs 1,267), takes 1.4× the STARTTLS sessions (1,845 vs 1,362)
  and drains faster (KumoMTA's drain is bimodal here); KumoMTA uses less CPU per relayed message (2.1 vs 3.2 ms) and a
  fifteenth of the memory.
- **Against Stalwart** (Stalwart does not sync): Stalwart accepts 24,000 (1 account) and 10,800 (8 accounts) mailbox
  messages per second and delivers 1,263 and 7,125. Like for like (`fsync = false`, 16 workers), v4 delivers 1,462
  msg/s for 1 account (1.16× Stalwart; 1,902 msg/s with 4 workers, 1.51×) and 1,661 msg/s for 8 accounts (0.23×
  Stalwart; 1,694 with 4 workers), at 4–5× Stalwart's CPU per message (2–2.5× with 4 workers). Durable v4 delivers 818
  and 1,073 msg/s. Stalwart's relay delivers 6,265 msg/s to the sink, v4 without fsync 6,700.
- **IMAP:** v4 sustains 673 imaptest commands/s without errors, Dovecot 150, through each server's own daemon with
  hashed passwords; v4 uses more CPU per command (12.0 vs 8.9 ms) and 2.8 GB against Dovecot's 111 MB. Stalwart's run
  is not comparable (errors).
- **Publishable:** v3 (every row), KumoMTA (relay, STARTTLS, drain), Postfix (STARTTLS, drain), Dovecot (IMAP rate),
  and Stalwart's 1-account mailbox delivery and relay delivery like for like (`fsync = false`), each with its CPU and
  memory columns. Not in v4's favour: Postfix's durable relay rate, every memory and CPU comparison with Postfix,
  KumoMTA and Dovecot, Stalwart's 8-account mailbox rate, and Stalwart's SMTP acceptance rate and CPU/memory.

## Caveats (what favours whom)

- **Durability differs.** Stalwart (no documented setting; its RocksDB WAL is written without a sync) and Haraka v3
  (its queue never fsyncs) acknowledge mail before it is on disk. On gp3 a sync costs about a millisecond, so every
  relay and mailbox row favours them against Postfix, KumoMTA, Dovecot and Haraka v4. The `haraka-v4-nofsync` rows
  use v4's `queue.ini` and `store.ini` `fsync = false` settings (docs/guide, Durability: a power loss can lose
  accepted mail, a process crash cannot).
- **Separate runs on separate instance pairs.** The competitor rows (5 repetitions) and the v4 runs (3 each) ran on
  different c7i.4xlarge pairs in the same AZ; the same server varied by up to a few per cent between such runs.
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

Ten runs on EC2 so far, 2 × c7i.4xlarge each (USD 0.714/h): USD 11.00 in all, plus a few cents of gp3; the latest,
hv4b-20261202T173952Z, 30 minutes, USD 0.71. Every instance, volume, security group, placement group and key pair was
deleted; `describe-instances` and `describe-volumes` with tag `Project=haraka-v4-bench` returned none after each run.

## Re-run

```sh
AWS_PROFILE=… AWS_REGION=… BENCH_STEPS=compare bench/ec2/run.sh
# one compare.sh run per line of BENCH_COMPARE_ENV, LABEL to tell settings apart, e.g.:
#   SERVERS='haraka-v4 haraka-v4-nofsync' ROWS='relay-2k-c50 relay-2k-1msg-starttls-c50 outbound-drain' REPS=3
#   SERVERS='haraka-v4 haraka-v4-nofsync' ROWS='mailbox-1 mailbox-8' HARAKA_NODES=cpus STORE_PROCESSES=4 LABEL=-n16-sp4
#   SERVERS=haraka-v4 ROWS=imap-stress HARAKA_NODES=cpus STORE_PROCESSES=4 LABEL=-n16
```

Raw samples: [results/ec2-compare/](results/ec2-compare/) (`samples-<run>.jsonl`).
