# Haraka v3 → v4 feature parity

What a v3.4.2 operator gets in v4, feature by feature. Each row says one of:

- **runs unchanged**: the v3 code runs on the v4 legacy stage, proven through the real `createServer` path.
- **native**: v4 has its own implementation (named), under the v3 name where config/plugins lists one.
- **missing**: not in v4 yet.

v4 ships the v3.4.2 bundled plugins unmodified (`packages/legacy/plugins`), so an unchanged config/plugins finds them,
and native ports under the same names take precedence (decisions P1–P3). Upgrade notes: [the guide](../guide/upgrading-from-v3.md).

Tests: `packages/legacy/test/parity.test.ts` (bundled plugins, TCP sessions against `createServer` with an install root
in the OS temp dir), `packages/plugin-bundled/test/bundled.test.ts` (native ports), `docs/x-parity/harness/run.ts`
(npm plugins, v3 against v4).

## Plugins bundled in Haraka v3 (`plugins/**`)

| v3 plugin | v4 | Proof / notes |
|---|---|---|
| `block_me` | runs unchanged | parity.test.ts: appends to `mail_from.blocklist`, refuses unlisted senders |
| `data.signatures` | runs unchanged | parity.test.ts: 550 on a signature |
| `delay_deny` | runs unchanged | parity.test.ts: an EHLO refusal is held until `rcpt_ok`. Needed the `deny` hook params fix (P10) |
| `prevent_credential_leaks` | runs unchanged; **inactive after real AUTH** | Works when `notes.auth_passwd` is set (parity.test.ts). v4 AUTH (`@haraka/auth`) never keeps the plaintext password in session notes, so after a real login the plugin has nothing to match. Gap |
| `process_title` | runs unchanged | parity.test.ts: `Haraka cn=… msgs=…`. `out=` shows the legacy shim's counter, not the v4 queue |
| `profile` | native: notice | Obsolete (`v8-profiler`); use `node --cpu-prof` |
| `rcpt_to.host_list_base` | runs unchanged | Base of `in_host_list`; `inherits()` finds it in the bundled dir |
| `rcpt_to.in_host_list` | runs unchanged | parity.test.ts: `host_list`, `host_list_regex`, relaying local sender, `host_list.anti_spoof`. Native equivalent: smtp.ini `host_list`, or the directory's domains |
| `record_envelope_addresses` | runs unchanged | parity.test.ts. As in v3 it must come before the rcpt plugin that answers OK |
| `reseed_rng` | native: notice | Obsolete: `Math.seedrandom` is gone; `node:crypto` needs no reseed |
| `status` | native `status` | bundled.test.ts: `STATUS QUEUE LIST/STATS/INSPECT/DISCARD/PUSH`, `POOL LIST`, local clients only (P5). Same operations: `/api/v1/queue*` |
| `tarpit` | runs unchanged | parity.test.ts: delays the hooks in `tarpit.ini` by `notes.tarpit` |
| `tls` | native: built in | `tls.ini` + `[listener:*] tls=`; the plugin line logs a notice (bundled.test.ts) |
| `toobusy` | native `toobusy` | bundled.test.ts: 421 while the event loop lags past `toobusy.maxlag`. v3's toobusy-js is WTFPL (P3) |
| `xclient` | native: built in | bundled.test.ts: XCLIENT from hosts in `config/xclient.hosts` or smtp.ini `[xclient] hosts` (P6) |
| `auth/auth_base` | native: `@haraka/auth` | v4 handles AUTH in the session through the SASL service; v3 auth plugins load but are never asked |
| `auth/flat_file` | **missing** | Users in `auth_flat_file.ini` must move to the directory (`haraka auth user add`) |
| `auth/auth_proxy`, `auth/auth_bridge` | **missing** | Need v3 core `tls_socket`/`smtp_client` |
| `auth/auth_vpopmaild` | **missing** | |
| `queue/deliver` | runs unchanged | parity.test.ts: through the outbound shim into the v4 queue. Redundant: v4 queues relayed mail itself |
| `queue/discard` | runs unchanged | parity.test.ts |
| `queue/lmtp` | runs unchanged, **routing lost** | Queues through the shim, but `lmtp.ini` hosts are not used (v4 outbound has no `get_mx` for legacy plugins). Native: the `deliver` service (LMTP-out) |
| `queue/qmail-queue` | runs unchanged | parity.test.ts with a stand-in `qmail-queue`: message on fd 0, envelope on fd 1 |
| `queue/quarantine` | runs unchanged | parity.test.ts: `quarantine_path`, sub-directory, `quarantine_action` |
| `queue/smtp_bridge` | **missing** | Loads; its `get_mx` hook is not run for legacy plugins |
| `queue/smtp_forward` | **missing** | Needs v3 core `smtp_client`. Nearest native: outbound.ini `[relay]` (asynchronous, through the queue) |
| `queue/smtp_proxy` | **missing** | Needs v3 core `smtp_client` |
| `queue/test` | runs unchanged | parity.test.ts |

## Plugins installed with v3 (`optionalDependencies` of Haraka 3.4.2)

Differential run (P11): each plugin with its default config, followed by `rcpt_to.in_host_list` and a capture queue
plugin, one SMTP transaction (EHLO, MAIL, RCPT, DATA with a MIME attachment, QUIT), the same install root for v3.4.2
and for the v4 CLI. No backing services run (no Redis, spamd, clamd; DNS lookups are live), so the run shows that
each plugin loads, survives a transaction and decides as v3 does when its service is absent. Codes compared; texts
differ by design (enhanced status codes, no queue id in the 250). Re-run: `node docs/x-parity/harness/run.ts
<npm-root>`; results in `harness/results.json`.

| Plugin | v4 runs | v3 codes | v4 codes | Result | Notes |
|---|---|---|---|---|---|
| `access` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `aliases` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `asn` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `attachment` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `bounce` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `clamd` | legacy | 220 250 250 250 354 450 221 | 220 250 250 250 354 450 221 | same | clamd not running: both answer 450 (v4 also has native `clamav`) |
| `dcc` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 451 221 | **differs** | dccifd not configured: the plugin throws. v3 logs and accepts; v4 answers 451 (crash → 4xx, 00 §9.1). `dcc on_error=continue` restores v3 |
| `dkim` | native dkim | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same | v4 runs native `dkim` (verify only). v3 `dkim` also signed: list `dkim_sign` for signing |
| `dns-list` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `early_talker` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `fcrdns` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `geoip` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `greylist` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `headers` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `helo.checks` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `karma` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `known-senders` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same | fixed here: `next(null, null, x)` was taken as a crash |
| `limit` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `mail_from.is_resolvable` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `messagesniffer` | legacy | 220 250 250 250 354 <cl <cl | 220 250 250 250 354 <cl <cl | same | no SNF server: an uncaught exception ends the process in v3 and v4 alike |
| `qmail-deliverable` | legacy | 220 250 250 450 221 | 220 250 250 450 221 | same | no qmail-deliverabled: both answer 450 |
| `relay` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `rspamd` | native rspamd | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same | v4 runs native `rspamd` |
| `spamassassin` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same | fixed here: `message_stream.unpipe` was missing and killed the process |
| `spf` | native spf | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same | v4 runs native `spf` (findings + policy) |
| `syslog` | legacy | — | — | same (fails in both) | native addon (`modern-syslog`) not built (`--ignore-scripts`); fails to load in both |
| `uribl` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |

`on_error=continue` on the config/plugins line gives a v3 plugin v3's crash behaviour back: checked for `dcc` (250) and
for `accounting-files`, whose `init_master` crash then no longer stops the boot.

## Third-party npm plugins (top downloads, scratch/compat-surface)

Same harness. WildDuck plugins are EUPL and were not run (clean-room rule).

| Plugin | v4 runs | v3 codes | v4 codes | Result | Notes |
|---|---|---|---|---|---|
| `@tao.dong/haraka-plugin-duotail` | legacy | — | — | same (fails in both) | needs Kafka settings; refuses to start in both |
| `haraka-plugin-arc` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-mongodb` | legacy | — | — | same (fails in both) | native addon not built; fails to load in both |
| `@ohos-ports/haraka-plugin-syslog` | legacy | — | — | same (fails in both) | native addon not built; fails to load in both |
| `@ohos-ports/haraka-plugin-attachment` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-pinehub` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same | no upload URL configured: logs an error in both, mail accepted |
| `@mailprotector/haraka-plugin-s3-fetch` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `@mailprotector/haraka-plugin-prometheus` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-geoip-lite` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-zone-eu-rspamd` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `@mailprotector/haraka-plugin-secrets-manager` | legacy | 220 250 250 250 354 250 221 | — | **differs** | its `init_master` throws without config. v3 logs and runs; v4 stops at boot (an `init_*` crash stops startup, WP0 #8) |
| `haraka-plugin-opentelemetry` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `@mailprotector/haraka-plugin-queue-rails` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 451 221 | **differs** | calls `mail_from.address()` (address-rfc2821 API) in `queue`: throws in both; v3 continues to the next queue plugin, v4 answers 451 |
| `haraka-plugin-opendkim` | legacy | — | — | same (fails in both) | native addon not built; fails to load in both |
| `haraka-plugin-accounting-files` | legacy | 220 250 250 250 354 250 221 | — | **differs** | `init_master` throws (`cfg.hasOwnProperty`): v3 logs and runs; v4 stops at boot (WP0 #8) |
| `haraka-plugin-resque` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-access-auth` | legacy | 220 250 250 250 354 250 221 | 220 250 550 221 | **differs** | calls `mail_from.address()`: throws in v3.4.2 (address is a property); v4 gives it the old address shape (02 §5.4), so it runs and enforces its rule (550) |
| `haraka-plugin-amqp_reporting` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-domain-aliases-etcd-config` | legacy | — | — | same (fails in both) | requires a sibling `haraka-necessary-helper-plugins` checkout; fails in both |
| `@mailprotector/haraka-plugin-rcpt-to-accept-all` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-ldap-authn` | legacy | 220 250 250 250 354 250 221 | 220 250 250 250 354 250 221 | same |  |
| `haraka-plugin-host-list-check-etcd` | legacy | — | — | same (fails in both) | requires a sibling `haraka-necessary-helper-plugins` checkout; fails in both |

Summary: of 22 third-party plugins, 12 behave as in v3, 6 fail in both for reasons outside Haraka (native addons not
built, missing sibling checkouts, required config), 1 runs better in v4 (`access-auth`), and 3 differ by the v4 crash
policy (a plugin crash answers 4xx; an `init_*` crash stops the boot). All 27 bundled org plugins behave as in v3 except
`dcc` (crash policy).

## Core features

| v3 feature | v4 | Notes |
|---|---|---|
| `haraka -c <dir>` | same | `<dir>/config` when present (v3 layout) |
| `-v`, `-h` | same | |
| `-i`/`--install <dir>` | native: `haraka quickstart <domain> --dir` | Writes a whole-suite install (directory, DKIM, TLS) |
| `-f`/`--force` | `haraka quickstart --force` | |
| `-l`/`--list` | **missing** | |
| `-p`/`--plugin <name>` | **missing** | Plugin scaffold |
| `-o`/`--order` | **missing** | `haraka config check` resolves every plugin |
| `-t <plugin>` (`--ip`, `--helo`, `--envfrom`, `--message`, `--dump-mime`, …) | **missing** | |
| `--qlist`, `--qstat`, `--qunstick [domain]` | **missing** in the CLI | Admin API: `GET /api/v1/queue`, `GET /api/v1/queue/stats`, `POST /api/v1/queue/retry?domain=` |
| STATUS SMTP verb | native `status` plugin | See above |
| INTERNALCMD | **missing** (not planned) | v3 ran any master `Server` method named over SMTP. Use signals and the admin API |
| SIGINT, SIGTERM | graceful drain | v3 drained on SIGINT, and on SIGTERM only as pid 1 |
| SIGHUP | **changed**: reloads config | v3 flushed the temp-fail queue; v4: `POST /api/v1/queue/retry` |
| SIGUSR2 | **missing** | v3 restarted cluster workers one by one |
| `http.ini` + express (`init_http`, `init_wss`, `server.http.app`) | native: the shared HTTP listener, `HttpMount`, admin routes extension point | Legacy plugins that use `server.http.app` (express) do not get one. Gap |
| `plugin_timeout`, `<name>.timeout` | same for legacy plugins | Native plugins: `timeout_ms=` on the config/plugins line; the phase deadline is smtp.ini `plugin_timeout` |
| Outbound queue directory | same | The FS queue store reads a v3 queue in place |
