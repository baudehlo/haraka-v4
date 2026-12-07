# t-ops status

Ops leftovers from the parent's brief, one commit each. Branch `t-ops` from main 9505c0a0 (PR #6 merged into main
after the branch point; the files it touches were left alone).

## ARC sealing of what the suite forwards (`feat(mailauth)`)

- `plugins/mailauth/src/seal.ts`: `createArcSealer`, the native port of haraka-plugin-arc (MIT). mailauth's
  `authenticate` with `seal` verifies the message as it goes out (SPF for the arrival IP and the envelope sender
  before SRS, DKIM, DMARC, the chain) and returns the set; no key, a DNS timeout, a chain whose newest seal says
  `cv=fail`, or a non-ASCII A-R value leaves the forward unsealed and logs why under the item's ids.
- Hook point: `createQueueForward`'s `seal` option (`@haraka/sieve`), passed by `sieveDeliverySeams`; the deliver
  service builds it from `arc.ini [seal]` (`arcForwardSeal`), with the domain's first DKIM key from
  `dkimKeyStoreRef`, else `dkim_sign.ini keys_dir`. `@haraka/mailauth` is imported only when arc.ini has a `[seal]`
  section (lazyPlugins' rule). Decision N32 (native port, plugin not shipped); s-outbound A9 updated.
- Quickstart writes `config/arc.ini` (`[seal] domain=<domain>`). **The live install has no such file**: add
  `config/arc.ini` with `[seal]\ndomain=baudehlo.com` and restart to seal; its DKIM key `r…` under `config/dkim/`
  is the sealing key (no new DNS record).
- Tests: `plugins/mailauth/test/seal.test.ts` (seal then verify with mailauth: first hop, second hop `cv=pass`,
  `cv=fail` then never again, no key, key store throwing, timeout with the item ids in the log, non-ASCII, Ed25519),
  `packages/protocols/sieve/test/delivery.test.ts` + `services.test.ts` (the seam), `packages/kernel/haraka/test/
  arc-seal.test.ts` (the real server: alias forward sealed and verified, keys_dir + authserv-id, enabled=false, no
  domain, no config).

## Bench ports (`fix(bench)`)

`bench/lib/ports.ts` holds the fixed ports, all below 32768 now: v4 24500–24503, v3 24525–24528, IMAP perf 24600,
mailbox 24700; the EC2 user-data reserves 24500-24999; README and tests follow. Guard test in
`test/bench/harness.test.ts` (every fixed port below 32768 and inside the reserved range).

Workflows (manual, N22), run on **main** (this branch is not pushed): `bench.yml` (areas=smtp, reps=1) run
47834700176 success in 4m42s; `imaptest.yml` (stress-secs=10) run 47834706682 success in 54 s (74 groups, 1 failed
group = the known uidbatches disagreements, stress 0 errors, Dovecot diff 180 messages / 87 commands / 31 differ
after normalising / 23 after canonical ordering / 0 unexplained). Bench v4/v3 msgs/s on the hosted runner: 2k
lockstep 3065/1754, pipelined 4614/1241, 1 msg 1501/1050, 100k 2564/661, 5m 165/20, STARTTLS 539/316, realistic
956/673. Nothing to fix.

## Blob-pack read handles (`fix(blob-pack)`)

A process kept its cached read handle of a segment another process retired and unlinked until the LRU evicted it
(16 other segments), pinning the file's blocks. `Catalog.changed()` (SQLite `PRAGMA data_version`, one prepared
statement per read) and `sweepRetired()` drop such handles before a read takes a cached handle, and an unref'd 60 s
timer does it for an idle process. `test/read-cache.test.ts` runs a second process (`fixtures/reader.ts`) and counts
its fds through `/dev/fd`. Decision docs/s-blobpack/DECISIONS.md P7.

## Docker entrypoint (`fix(bundle)`)

`entrypoint.sh` passes `--password-file /data/admin.password` and no `--password`; `HARAKA_ADMIN_PASSWORD` is gone
(the password is generated into the volume, mode 0600). README, guide and compose comment say where to find it. The
smoke runner reads it from the container. Test: `docker-smoke.test.ts` runs the entrypoint with a stub `node` and
checks the command lines. Ran the real smoke here (OrbStack): all steps ok, including
`the admin password is in /data/admin.password (0600)`.

## ACME orders (`fix(onboard)`)

`AcmeManager.order(names)` starts one order per certificate: at most `MAX_NAMES_PER_CERTIFICATE` (100), a domain's
names together (a name's domain is its last two labels), a domain with more names than one certificate holds split
across orders; the orders run one after the other (the fake CA reset connections under four parallel 100-name
orders). The cert store already answered by SNI; a test now covers it across four certificates. The API route keeps
its 100-name cap and returns its one order. `configDirOf` moved to haraka (onboard re-exports it). Decision
docs/s-admin/DECISIONS.md A31.

## Result

`npm run ci` on the final tree: licences 315 packages, 0 errors; lint, format and typecheck clean; 6369 tests
(6368 pass, 1 skip that main has too); coverage gate ok (plugins/mailauth 100 / 97.67 / 100, haraka 99.54 / 95.41 /
97.49, blob-pack 99.23 / 98.37 / 95.35, onboard 99.59 / 97.58 / 98.88, sieve 99.50 / 97.20 / 98.44); build ok.
No untracked files.

## Re-run

```sh
node --test plugins/mailauth/test/seal.test.ts packages/kernel/haraka/test/arc-seal.test.ts
node --test 'packages/protocols/sieve/test/**/*.test.ts' 'packages/services/onboard/test/**/*.test.ts'
node --test packages/storage/blob-pack/test/read-cache.test.ts test/bench/harness.test.ts
node --test packages/kernel/bundle/test/docker-smoke.test.ts
npm run ci
```

## Gaps / notes for owners

- `dkimKeyStoreRef` is provided by nothing in the suite, so DSNs are not DKIM-signed (O33a's "when a
  `dkimKeyStoreRef` service exists"); ARC sealing falls back to `dkim_sign.ini keys_dir` for the same reason.
  Providing the file key store from the server would fix both.
- ARC sealing covers delivery's forwards only; `queue/smtp_forward` and relaying sessions are not sealed.
