# p-perf status

Branch `p-perf`, worktree /Users/matt/Dev/haraka-v4-p-perf. Task: measure v4 against v3 on current main, fix what is
slower or misses a budget (phase 1, this Mac); run the comparison on EC2 with competitors (phase 2).

## Done

- `node bench/suite.ts`: the whole comparison in one command (SMTP, outbound, mailbox, IMAP 100k, imaptest), 5
  interleaved repetitions, median and min–max, machine and load recorded. bench/README.md.
- Baseline and after-fix numbers: [RESULTS.md](RESULTS.md) (summary table, fixes table), raw files in
  [results/](results/).
- Fixes (one commit each): deliver concurrency 32; FS queue lease index and per-destination `ready()`; deliver worker
  refill + lost wake-up; legacy config reads from memory; MailView on a shared prototype. Decisions P1–P10.
- bench/ec2/: `run.sh` (two c7i.4xlarge, cluster placement group, gp3 data volume, self-terminating after 420 min,
  trap-terminated, tagged Project=haraka-v4-bench), `compare.sh` with Postfix, KumoMTA, Stalwart, Dovecot (black box,
  pinned; bench/ec2/COMPETITORS.md), written by the p-perf-ec2 sub-agent and merged.

## In progress

- EC2 run hv4b-20261202T001452Z (started 00:15 UTC): the suite with the load generator on the second box, then the
  competitor comparison. Results → docs/p-perf/COMPARISON.md.
- Peak RSS under connection churn (RESULTS Findings 6).

## Not fixed (owners named in RESULTS Findings)

- blob-pack catalog checkpoints block the event loop 10–50 ms (blob-pack); ~30 directory queries per delivered
  message (auth); 5 MB DATA at 1.23 ms CPU/MB (smtp); idle RSS per connection.

## Reported to the parent (not mine to fix)

- Found by p-perf-ec2: with `smtp.ini nodes>0` on Linux and `http.ini enabled=true`, every worker after the first
  dies with EADDRINUSE on the admin port (http.ts listen() has no reusePort); `outbound.ini [main] enabled=false` is
  logged as reloaded but delivery continues.

## EC2 spend (cap USD 40, stop before 35)

| run | instances | time | estimate |
| --- | --- | --- | --- |
| hv4b-20261202T000454Z (aborted: user-data placeholder bug) | 2 × c7i.4xlarge (USD 0.714/h) | 10 min | USD 0.23 |
| hv4b-20261202T001452Z | 2 × c7i.4xlarge | running | – |

## Re-run

```sh
npm ci && npm run bench:setup && node bench/v4-setup.ts
node bench/suite.ts --reps 5                     # ~60 min; results in bench/results/<timestamp>/
node bench/mailbox/run.ts --accounts 8 --duration 10 [--deliver-concurrency 32] [--queue-fsync false]
AWS_PROFILE=… AWS_REGION=… bench/ec2/run.sh      # EC2: two instances, always terminated (bench/ec2/COMPETITORS.md)
```
