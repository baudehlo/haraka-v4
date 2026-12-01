# p-perf status

Branch `p-perf`, worktree /Users/matt/Dev/haraka-v4-p-perf. Task: measure v4 against v3 on current main, fix what is
slower or misses a budget (phase 1, this Mac); prepare the EC2 run (phase 2).

## Done

- `node bench/suite.ts`: the whole comparison in one command (SMTP, outbound, mailbox, IMAP 100k, imaptest), 5
  interleaved repetitions, median and min–max, machine and load recorded. bench/README.md.
- New: `bench/mailbox/run.ts` (SMTP → queue → deliver → store, 1 and 8 accounts), smtpgen `rcpts=` and `total=`.
- Harness fixes: v4 bench instances lift the per-address connection cap (idle-5000 hung), smtpgen ends sessions with
  an RST (one-message runs measured ephemeral-port exhaustion), ports moved to 40500–40999.
- Baseline measured: [RESULTS.md](RESULTS.md), raw files in [results/baseline/](results/baseline/).
- bench/ec2/: `run.sh` (two instances, cluster placement group, gp3 data volume, self-terminating, trap-terminated,
  tagged Project=haraka-v4-bench), `user-data.sh`, `remote.ts` (load over ssh). Competitor configs and the comparison
  script are being written on branch p-perf-ec2 (sub-agent).

## In progress

- Fixes: deliver concurrency, FS queue `ready`/`lease` scans (branch p-perf-fix, measured before merging here).

## Gaps

- No EC2 run yet (phase 2 waits for the fixes).

## EC2 spend

USD 0 so far (no instance started). Cap USD 40, stop before 35.

## Re-run

```sh
npm ci && npm run bench:setup && node bench/v4-setup.ts
node bench/suite.ts --reps 5                     # ~50 min; results in bench/results/<timestamp>/
node bench/mailbox/run.ts --accounts 8 --duration 10 [--deliver-concurrency 32]
```
