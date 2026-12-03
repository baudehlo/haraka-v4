# p-perf status

Branch `p-perf`, worktree /Users/matt/Dev/haraka-v4-p-perf. Task: measure v4 against v3 on current main, fix what is
slower or misses a budget (phase 1, this Mac); run the comparison on EC2 with competitors (phase 2).

## Done

- `node bench/suite.ts`: the whole comparison in one command (SMTP, outbound, mailbox, IMAP 100k, imaptest), 5
  interleaved repetitions, median and min–max, machine and load recorded. bench/README.md.
- Baseline and after-fix numbers: [RESULTS.md](RESULTS.md) (summary table, fixes table), raw files in
  [results/](results/).
- Fixes (one commit each): FS queue shared mode (lost claims, watch batches); IMAP lazy grant watch; wire
  end-of-session timer leak; DATA scanner on a one-byte string; store RPC codec without
  replacer/reviver; deliver concurrency 32; FS queue lease index and per-destination `ready()`; deliver worker
  refill + lost wake-up; legacy config reads from memory; MailView on a shared prototype. Decisions P1–P15.
- bench/ec2/: `run.sh` (two c7i.4xlarge, cluster placement group, gp3 data volume, self-terminating after 420 min,
  trap-terminated, tagged Project=haraka-v4-bench), `compare.sh` with Postfix, KumoMTA, Stalwart, Dovecot (black box,
  pinned; bench/ec2/COMPETITORS.md), written by the p-perf-ec2 sub-agent and merged.

- EC2: the suite on Linux (RESULTS.md, Linux section) and the competitor comparison ([COMPARISON.md](COMPARISON.md)):
  with the partitioned queue (main), v4 beats v3 like for like in every relay, STARTTLS and drain row (2.4×, 1.4×,
  3.3× at 16 workers), beats KumoMTA, ties Postfix's drain and beats its STARTTLS; Postfix keeps the durable relay
  rate (1.4×) and memory; Stalwart (not durable) the mailbox rows against one v4 process.
- FS queue shared mode (P15): the 16-worker drain 686 → 2,007 msg/s on EC2.

- p-perf3 (2026-12-02): the mailbox and IMAP rows re-measured fairly on EC2 (run hv4b-20261202T052246Z): mailbox with
  workers and FTS5 (best of nodes 4/8/16 × store processes 2/4/8: `nodes=4`, 4 store processes; 804 and 922 delivered
  msg/s for 1 and 8 accounts, Stalwart 1,263 and 7,125, not durable); IMAP through the `haraka` daemon with scrypt
  hashes and `nodes=cpus` (739 commands/s, Dovecot 150). COMPARISON.md updated. bench/ec2: `LABEL`, one compare run
  per `BENCH_COMPARE_ENV` line, `STORE_PROCESSES`, `SEARCH`, `MODE=imap` runs the daemon.
- Worker memory (RESULTS.md, Memory with workers): young-generation cap for workers (P17), outbound deadline timers
  (P18), `@haraka/mailauth` on demand (P19): a relay worker's peak ~230 → ~105 MB in a Linux container.

- p-perf4: IMAP `\Recent` owned by the store (`claimRecent`, P20); socket paths over `sun_path` refused at start
  (P21); store drivers, dav and imip load on demand (P22, idle −4 to −7 MB per process); the supervisor indexes FTS5
  for all workers (P23) and blob-pack takes no catalog write lock for a new blob (P24): `nodes=16` mailbox in the
  container 537 → 935 msg/s, 10.0 → 5.9 ms CPU per message (RESULTS.md, Mailbox delivery with workers).

- p-perf5: store RPC writes once per loop turn (P25); auth loads pg/ldapts/jose per backend (P26, −3.5 to −6 MB
  idle); SQLite directory reads from memory until the file changes (P27, 29.1 → 0.01 statements per message); blob-pack
  catalog checkpoints in a store process and lock waits off the loop (P28).

- p-perf follow-up (2026-12-02, run hv4b-20261202T173952Z, 30 min, USD 0.71): measured `haraka-v4-nofsync` mailbox
  rows (`queue.ini` and `store.ini` `fsync = false`, FTS5, 4 store processes) like for like with Stalwart — 1,462
  (1 account) and 1,661 (8 accounts) delivered msg/s with 16 workers, and 1,902 / 1,694 with 4 workers (Stalwart
  1,263 / 7,125). Checked `--max-semi-space-size=64` vs default P17 (8 MB) on the same pair: 64 MB was slower on every
  relay row (−3.7 % plain, −5.9 % STARTTLS, −1.7 % drain) with +12–15 % CPU and +400–675 MB peak memory, ruling out
  P17 as the cause of the `042105Z`→`131737Z` relay drop. COMPARISON.md, RESULTS.md and COMPETITORS.md updated.

- p-ec2 verification (2026-12-02, run hv4b-20261202T221308Z, 55 min, USD 1.30): added `USE_DIST=1` compiled `dist/*.js`
  staging to `bench/ec2/haraka-v4/run.sh` and measured current `main` (`4d7ee76d`, Levers 1–3 + compiled JS) across
  relay, STARTTLS, drain, mailbox (`n8-sp8`, `n16-sp8`, `n4-sp4`, durable + `nofsync`), and IMAP (57/57 samples, 0
  errors, 0 undelivered). Best 16-vCPU mailbox topology `n8-sp8`: durable 1,655 / 1,964 msg/s (beating non-syncing
  Stalwart's 1,263 on 1-account), `nofsync` 3,110 / 3,974 msg/s (2.46× / 0.56× Stalwart; `n4-sp4` 3,150 at Stalwart's
  exact 1.61 ms/msg CPU; `n16-sp8` 4,053 on 8-account). Relay 2,757 / 7,747, STARTTLS 2,175 / 3,092, drain 9,355 /
  15,072 msg/s; IMAP 671 cmd/s with peak RAM 2,829 → 2,011 MB (−818 MB). COMPARISON.md, RESULTS.md and COMPETITORS.md
  updated.

- p-ec2b verification (2026-12-03, run hv4b-20261203T143548Z, 51 min, USD 1.21): `DIRECT_LOCAL=1` in
  `bench/ec2/haraka-v4/run.sh` (opt-in `deliver.ini [main] direct_local`), and current `main` (`f3af5522`: perf-storage,
  perf-ingest, perf-r2, security fixes) measured on relay, STARTTLS, drain, mailbox (`n8-sp8` queued and `direct_local`,
  `n16-sp8` `direct_local`, durable + `nofsync`) and IMAP (57/57 samples, 0 errors, 0 undelivered). Mailbox `n8-sp8`
  durable 1,867 / 1,956 msg/s (1 / 8 accounts; 1.48× Stalwart on 1 account), `nofsync` 3,703 / 4,899; `direct_local`
  −18–31 % CPU at `n8-sp8`, `nofsync` 8-account 5,854 msg/s (0.82× Stalwart), but durable 1,388 / 1,521 (50 sessions
  each wait for their own synced commit). Relay 2,765 / 8,879, STARTTLS 2,279 / 3,242, drain 7,971 (−15 %, RESULTS
  Findings 13) / 14,771 msg/s; IMAP 665 cmd/s. COMPARISON.md, RESULTS.md and COMPETITORS.md updated.

## Not fixed (owners named in RESULTS Findings)

- CPU per mailbox message still grows with workers (container: 2.3 ms at one, 5.9 at 16): blob-pack catalog batches
  per worker, uncorked store RPC writes, per-partition queue syncs; TS type stripping ~25 MB per process (bundle:
  compile cache).
- blob-pack catalog checkpoints block the event loop 10–50 ms (blob-pack); ~30 directory queries per delivered
  message (auth); idle RSS per connection; the mailbox target on Linux (one process saturates at ~480 msg/s on c7i);
  IMAP `FETCH 1:* (FLAGS)` longest block 5.1 ms on c7i (budget 5).

## Reported to the parent (not mine to fix)

- `smtp.ini nodes > 0` start races (directory "database is locked", store sockets EADDRINUSE): fixed by x-workers.
- The queue partition per worker (x-workers XW7) is on main and measured on EC2 (COMPARISON.md); the mailbox path
  with workers is not measured on EC2.

- Found by p-perf-ec2: with `smtp.ini nodes>0` on Linux and `http.ini enabled=true`, every worker after the first
  dies with EADDRINUSE on the admin port (http.ts listen() has no reusePort); `outbound.ini [main] enabled=false` is
  logged as reloaded but delivery continues.

## EC2 spend (cap USD 40, stop before 35)

| run | instances | time | estimate |
| --- | --- | --- | --- |
| hv4b-20261202T000454Z (aborted: user-data placeholder bug) | 2 × c7i.4xlarge (USD 0.714/h) | 10 min | USD 0.23 |
| hv4b-20261202T001452Z (suite; stopped before its compare step) | 2 × c7i.4xlarge | 48 min | USD 1.14 |
| hv4b-20261202T003446Z (competitor comparison, 5 reps) | 2 × c7i.4xlarge | 175 min | USD 4.16 |
| hv4b-20261202T033114Z (v3/v4 relay rows, nodes=0) | 2 × c7i.4xlarge | 33 min | USD 0.78 |
| hv4b-20261202T035253Z (v4 relay rows, nodes=16, queue fix) | 2 × c7i.4xlarge | 27 min | USD 0.64 |
| hv4b-20261202T042105Z (v4 relay rows, partitioned queue on main) | 2 × c7i.4xlarge | 26 min | USD 0.61 |
| hv4b-20261202T050639Z (stopped after its first setting: run.sh read the other lines through ssh's stdin; fixed) | 2 × c7i.4xlarge | 8 min | USD 0.19 |
| hv4b-20261202T052246Z (v4 mailbox and IMAP settings) | 2 × c7i.4xlarge | 59 min | USD 1.40 |
| hv4b-20261202T131737Z (v4 rows on main with every fix: mailbox, relay, drain, IMAP) | 2 × c7i.4xlarge | 48 min | USD 1.14 |
| hv4b-20261202T173952Z (`haraka-v4-nofsync` mailbox n16/n4 + relay semi-space-64 check) | 2 × c7i.4xlarge | 30 min | USD 0.71 |
| hv4b-20261202T221308Z (`4d7ee76d` Levers 1–3 + `USE_DIST=1` compiled JS: relay, mailbox n8/n16/n4, IMAP) | 2 × c7i.4xlarge | 55 min | USD 1.30 |
| hv4b-20261203T143548Z (`f3af5522` perf-storage/ingest/r2 + `direct_local`: relay, mailbox n8/n8-dl/n16-dl, IMAP) | 2 × c7i.4xlarge | 51 min | USD 1.21 |
| hv4b-20261203T154505Z (outbound-drain A/B of the queue directory sync, Findings 13) | 2 × c7i.4xlarge | 79 min | USD 1.88 |
| hv4b-20261203T175000Z (IMAP A/B, Findings 14) | 2 × c7i.4xlarge | 34 min | USD 0.81 |
| **total** | | | **USD 16.20** (+ gp3 cents); nothing left running (describe-instances/volumes by tag: none) |

## Re-run

```sh
npm ci && npm run bench:setup && node bench/v4-setup.ts
node bench/suite.ts --reps 5                     # ~60 min; results in bench/results/<timestamp>/
node bench/mailbox/run.ts --accounts 8 --duration 10 [--deliver-concurrency 32] [--queue-fsync false] [--direct-local]
AWS_PROFILE=… AWS_REGION=… bench/ec2/run.sh      # EC2: two instances, always terminated (bench/ec2/COMPETITORS.md)
```
