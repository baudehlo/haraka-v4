# Org plugin suites on the v4 layer (2026-11-28)

Method (as the trial build, /Users/matt/Dev/haraka-v4-spike-compat/RESULTS.md): each of the 51
`scratch/repos/haraka-plugin-*` copied to `.work/plugins/<name>` with its own `npm install`; `npm test` run four ways:

- **baseline**: the haraka-test-fixtures 1.7.2 it declares;
- **v4 kit**: `node_modules/haraka-test-fixtures` replaced by a symlink to `packages/kernel/testing/haraka-test-fixtures`
  (the drop-in kit on `@haraka/legacy`), contract of 1.7.2 kept;
- **v4 runner, tempfail / continue**: the same kit with `HARAKA_TEST_KIT=runner`: every 3.x hook a suite calls through
  `callHook`/`call*` runs as a one-plugin chain through the production `HookRunner`, with
  `HARAKA_TEST_ON_ERROR=tempfail` (the v4 default) or `continue`. The plugin's own `next()` arguments are reported as
  given; only a crash or timeout takes the runner's verdict.

150 s limit per suite. Redis suites use a private `redis-server` on 127.0.0.1:6390 (a `config/redis.ini` written into
each redis plugin copy), because 6379 on this machine is another project's container. Failing-test sets were compared,
not only counts: every suite that fails, fails the same tests in all four runs.

| plugin | baseline | v4 kit | v4 runner, tempfail | v4 runner, continue | note |
|---|---|---|---|---|---|
| access | 68/0 | 68/0 | 68/0 | 68/0 |  |
| aliases | 34/0 | 34/0 | 34/0 | 34/0 |  |
| asn | 66/0 | 66/0 | 66/0 | 66/0 |  |
| attachment | 54/0 | 54/0 | 54/0 | 54/0 |  |
| auth-imap | 2/0 | 2/0 | 2/0 | 2/0 |  |
| auth-ldap | 4/0 | 4/0 | 4/0 | 4/0 |  |
| avg | 4/0 | 4/0 | 4/0 | 4/0 |  |
| bounce | 143/0 | 143/0 | 143/0 | 143/0 |  |
| clamd | 41/0 | 41/0 | 41/0 | 41/0 |  |
| dcc | 20/0 | 20/0 | 20/0 | 20/0 |  |
| dkim | 128/0 | 128/0 | 128/0 | 128/0 |  |
| dmarc-perl | 4/0 | 4/0 | 4/0 | 4/0 |  |
| dns-list | 28/0 | 28/0 | 28/0 | 28/0 |  |
| dovecot | 37/0 | 37/0 | 37/0 | 37/0 |  |
| early_talker | 10/0 | 10/0 | 10/0 | 10/0 |  |
| elasticsearch | 17/1 | 17/1 | 17/1 | 17/1 | needs Elasticsearch on :9200; one config test also fails on null-prototype ini sections |
| esets | 11/0 | 11/0 | 11/0 | 11/0 |  |
| fcrdns | 57/0 | 57/0 | 57/0 | 57/0 |  |
| geoip | 15/0 | 15/0 | 15/0 | 15/0 |  |
| graph | 4/0 | 4/0 | 4/0 | 4/0 |  |
| greylist | 43/0 | 43/0 | 43/0 | 43/0 |  |
| headers | 80/0 | 80/0 | 80/0 | 80/0 |  |
| helo.checks | 115/1 | 115/1 | 115/1 | 115/1 | haraka-config 1.8 null-prototype sections vs a `{}` literal (`is loaded after register`) |
| karma | 222/0 | 222/0 | 222/0 | 222/0 |  |
| known-senders | 26/0 | 26/0 | 26/0 | 26/0 |  |
| ldap | 62/39 | 62/39 | 62/39 | 62/39 | needs LDAP on 127.0.0.1:3389; killed at the 150 s limit |
| limit | 121/0 | 121/0 | 121/0 | 121/0 |  |
| log-reader | 61/1 | 61/1 | 61/1 | 61/1 | null-prototype ini section vs deepStrictEqual |
| mail_from.is_resolvable | 16/0 | 16/0 | 16/0 | 16/0 |  |
| mailauth | exit 1 | exit 1 | exit 1 | exit 1 | no test suite (`npm test` = echo + exit 1) |
| messagesniffer | 5/0 | 5/0 | 5/0 | 5/0 |  |
| milter | 3/0 | 3/0 | 3/0 | 3/0 |  |
| outbound-rate-limit | exit 0 | exit 0 | exit 0 | exit 0 | no test suite (`npm test` = echo) |
| p0f | 42/0 | 42/0 | 42/0 | 42/0 |  |
| qmail-deliverable | 83/0 | 83/0 | 83/0 | 83/0 |  |
| queue-rabbitmq | 17/0 | 17/0 | 17/0 | 17/0 |  |
| rcpt-ldap | exit 1 | exit 1 | exit 1 | exit 1 | test/index.js requires `address-rfc2821`, which is not in package.json |
| rcpt-postgresql | 2/0 | 2/0 | 2/0 | 2/0 |  |
| rcpt_to-strip-tagging | 3/0 | 3/0 | 3/0 | 3/0 |  |
| recipient-routes | 12/0 | 12/0 | 12/0 | 12/0 |  |
| redis | 35/1 | 35/1 | 35/1 | 35/1 | `populates plugin.cfg.redis` asserts the default port 6379; this run points redis.ini at a private redis on 6390 (below) |
| relay | 36/0 | 36/0 | 36/0 | 36/0 |  |
| rspamd | 101/0 | 101/0 | 101/0 | 101/0 |  |
| spamassassin | 40/0 | 40/0 | 40/0 | 40/0 |  |
| spf | 54/0 | 54/0 | 54/0 | 54/0 |  |
| syslog | 0/1 | 0/1 | 0/1 | 0/1 | `npm install` fails: native `modern-syslog` does not build on this macOS SDK |
| template | 7/1 | 7/1 | 7/1 | 7/1 | null-prototype ini section vs deepStrictEqual |
| uribl | 80/0 | 80/0 | 80/0 | 80/0 |  |
| vmta | 4/0 | 4/0 | 4/0 | 4/0 |  |
| watch | 48/0 | 48/0 | 48/0 | 48/0 |  |
| wildduck | exit 127 | exit 127 | exit 127 | exit 127 | `npm install` fails (`Invalid Version:`); grunt suite, no haraka-test-fixtures |

Totals:

- Green on baseline: 40 suites, 1768 tests. All 40 pass in all three v4 runs: **40/40 with on_error=tempfail and
  40/40 with on_error=continue**, 1768/1768 tests each.
- All tests across all suites: 2065 pass in each of the four runs.
- Expected tempfail-only differences: **none**. 11 plugins' suites (33 test files, 171 call sites) call hooks through
  the kit, and none of them asserts v3's throw → CONT: no suite drives a hook that throws or rejects through the kit.
  So the on_error default is exercised by `packages/kernel/legacy/test/runner.test.ts` and `bridge.test.ts`, not by the
  ecosystem.
- Not green on baseline, identical under v4: elasticsearch, helo.checks, ldap, log-reader, redis (the port
  redirect), syslog, template. No tests: mailauth, outbound-rate-limit. Not runnable: rcpt-ldap, wildduck.
- Differences from the trial build's table: redis 35/1 (the port redirect above; 36/0 there against a local 6379),
  recipient-routes 12/0 (8/4 there: its MULTI failure came from the shared redis), ldap 62/39 at 150 s (57/47 at 300 s).

Raw data: `ecosystem.json` here; logs were in `.work/results/` (deleted at clean-up).
