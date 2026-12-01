# p-perf decisions

Each entry: decision, why, the main alternative, how to change it.

## P1. One suite command, repetitions outermost, v3/v4 order alternating

`node bench/suite.ts` runs every area once per repetition (5 by default); inside a repetition each SMTP scenario runs
v3 then v4, the next repetition v4 then v3. Reported: median and min–max per metric. Why: the Mac is shared (other
agents, Docker, Matt's test instance), and load drifts over minutes; spreading each target's runs over the whole suite
and swapping who goes first keeps drift from favouring one side. Alternative: all repetitions of one scenario back to
back (faster to read, more exposed to drift). Change: `runSuite` and `order` in bench/suite.ts.

## P2. Bench ports 40500–40999

v4 instances 40500–40503, v3 40525–40528, mailbox bench 40700, IMAP perf 40600; everything else port 0. Why: the
task's range; v3 needs a fixed `listen=` in its config, and the instances are written once by `bench:setup`.
Change: `instances` in bench/lib/v3.ts, `v4Port` in bench/lib/v4.ts.

## P3. Bench v4 instances lift the per-listener connection caps

`max_connections=0`, `max_connections_per_ip=0` in the v4 bench `smtp.ini`. Why: since sec-input (2026-12-01) a v4
listener allows 100 connections per address by default; every bench connection comes from 127.0.0.1, so idle-5000
hung (sessions 101+ got 421 and the idle holder waited for ever) and the throughput scenarios would measure the cap.
v3 has no such cap. The idle holder now also resolves on close. Alternative: run the generator from many source
addresses (needs loopback aliases, root). Change: `writeV4Instance` in bench/lib/v4.ts.

## P4. The load generator ends each session with an RST

After the 221 to QUIT, smtpgen calls `resetAndDestroy()`. Why: on macOS (16,384 ephemeral ports, MSL 15 s, so
TIME_WAIT lasts 30 s) a one-message-per-session run at > 550 sessions/s exhausts the ports; whichever target ran
second then measured SYN retries (v4 2k-1msg 108 msg/s with a 2 s p99, STARTTLS 2.6 msg/s with a 6 s p99, in the
first baseline attempt). With the RST neither side keeps TIME_WAIT; v3 2k-1msg went from 786 to 3,497 msg/s (05's
v3 baseline: 3,500). Alternative: wait 30 s between scenarios (still saturates within one 12 s run at > 1,300/s).
Change: the `quit` case in bench/smtpgen/session.ts.

## P5. Mailbox bench: the real server, counted in the store

`bench/mailbox/run.ts` starts `haraka -c` with `@haraka/auth`, `store` (sqlite + blob-pack, 2 store processes),
`smtp` and `deliver`, accounts user0…user7@example.com, then loads SMTP with recipients cycling over the accounts.
Delivered messages are counted by reading each account database read-only; CPU is summed over the server and its
store processes (`ps`). Why: the path a real install runs (queue fsync, deliver worker, store processes), so the
number answers "how fast does mail reach a mailbox". Alternative: s-packperf's store-level `pack-bench.ts` (kept; it
isolates the store). Change: bench/mailbox/run.ts.

## P6. On macOS, Node's fsync is F_FULLFSYNC

Measured: `fs.fsyncSync` and `fs.fdatasyncSync` take 3.7–3.8 ms on this Mac, the same as `fcntl(F_FULLFSYNC)`
(4.3 ms, ~290/s for the whole device whatever the parallelism), against 0.1 ms for plain `fsync(2)`. libuv issues
F_FULLFSYNC on Apple platforms. docs/s-server/queue.md decision 4 says the opposite; it is wrong. Consequence: every
v4 path that fsyncs per message (FS queue enqueue, complete) is bound by device flushes on this Mac, near 300/s for
the queue and shared with every process on the machine. v3 never fsyncs its queue. These numbers are therefore
reported with the fsync cost named, and the Linux runs (bench/ec2) are the fair comparison. Alternative: none in
Node short of a native addon. Change: n/a.
