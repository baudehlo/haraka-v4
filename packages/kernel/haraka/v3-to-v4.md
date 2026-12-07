# Upgrading from Haraka v3

For developers: how the v3 code maps to v4 is in [internals-v3-to-v4.md](internals-v3-to-v4.md).

v4 runs a v3 install directory: `haraka -c /path/to/haraka` reads `config/`, loads `plugins/` and `node_modules/`, and
delivers the v3 queue directory in place. Without a `config/services` file it runs the SMTP listeners and outbound
delivery, as v3 did (N26); a `config/services` file lists the services to run. Without the `deliver` service, inbound
mail that no queue plugin takes gets v3's `451 Queuing declined or disabled`. Most v3 plugins run unchanged on the legacy stage; the rest have native
ports under the same names. This page lists what changes. The per-feature table, with the test behind each row, is
[docs/x-parity/parity.md](../../../docs/x-parity/parity.md).

## Before you switch

1. Install v4 beside v3 and run `haraka config check -c /path/to/haraka`. It resolves every config/plugins line and
   validates smtp.ini, http.ini and the listeners; a directory that does not exist, or has no config file, is an error
   (exit 1). `haraka -c` on a directory that does not exist stops with that message and makes nothing.
2. Read the boot log. Each line of config/plugins logs where it was found: your `plugins/` dir, `node_modules`, the v3
   plugins v4 ships (`packages/kernel/legacy/plugins`), or a native built-in. Built-ins that replace a v3 plugin with built-in
   behaviour (`tls`, `xclient`, `reseed_rng`, `profile`) log a notice saying where the feature lives now.
3. Check the behaviour changes below against your plugins, then move traffic.

## Plugins

| You have | In v4 |
|---|---|
| A plugin bundled with v3 (`block_me`, `tarpit`, `delay_deny`, `queue/qmail-queue`, …) | Runs unchanged from the copy v4 ships, or from a native port of the same name and config file |
| A copy of a bundled plugin in your own `plugins/` dir | Your copy wins, as in v3 |
| A package directory `plugins/<name>/` (`package.json` with `main`, e.g. a TypeScript build in `dist/`) | Loads by its `main`, as in v3, and wins over a built-in of that name |
| An npm plugin (`haraka-plugin-*`, scoped packages) | Loads on the legacy stage, found as Node finds packages from the install root (a workspace's hoisted `node_modules`, `NODE_PATH`); so do the bases it `inherits()`. All plugins installed with v3 3.4.2 behave as in v3 (one exception, below) |
| `spf`, `dkim`, `arc`, `rspamd` | An installed `haraka-plugin-<name>` (or `plugins/<name>`) runs as in v3, before v4's built-in of that name (N27). Without one, the native checks of those names run: `dkim` and `arc` verify only; add `dkim_sign` to sign (dkim_sign.ini, keys in `config/dkim/<domain>/<selector>.pem`), and list `@haraka/onboard/dkim` before `deliver` and `outbound` in `config/services` so DSNs and TLS reports are signed too (N39). v3's `arc` plugin sealed a relaying session at `data_post`; v4 seals what delivery forwards (aliases, lists, Sieve redirects) at the forward itself, with `arc.ini [seal] domain` and that domain's DKIM key (N34) |
| `spf.ini [skip] relaying`, `auth` (likewise `dkim.ini`, `arc.ini`, `dmarc.ini`, `auth_results.ini`) | Read as before, but both default to `true`: the native checks skip an authenticated or relaying session, and it gets no Authentication-Results or Received-SPF field. v3's spf plugin defaulted both to false but skipped private client IPs |
| `process_title` | Runs unchanged. With `nodes` > 0 each worker's title shows that worker's counters; the supervisor runs no plugins, so it has no title and no totals (use `/api/v1/metrics`; N23) |
| `clamd` | Still runs as the npm plugin; v4 also has the native `clamav` check |
| `auth/flat_file` | Native: your `[users]` log in unchanged. PLAIN and LOGIN need TLS first (see below). Like every auth plugin it provides the server's SASL service, so use one auth plugin, or `@haraka/auth`, per server |
| `queue/smtp_forward`, `queue/smtp_proxy`, `queue/lmtp` | Native ports reading the same ini files |
| `auth/auth_proxy`, `auth/auth_bridge`, `auth/auth_vpopmaild` | Native ports reading auth_proxy.ini / smtp_bridge.ini / auth_vpopmaild.ini |
| `queue/smtp_bridge` | Not available: it reused the client's password, which v4 does not keep. Use outbound.ini `[relay]` with fixed credentials |
| An old name v3 redirected (`dnsbl`, `rate_limit`, `data.headers`, `max_unrecognized_commands`, …) | Redirected the same way, with v3's notice. `dkim_sign` is the native v4 signer |
| A plugin using `server.http.app` (express) | Not available. Native plugins add routes through the admin API extension point |
| A plugin on outbound hooks (`get_mx`, `send_email`, `deferred`, `bounce`, `delivered`, `pre_send_trans_email`) | Runs with v3's arguments (`hmail.todo`, `num_failures`) and verdicts. `hmail.path` is null; `bind_helo` is ignored; `pre_send_trans_email` runs for relayed SMTP mail only. Checked: relay, recipient-routes, qmail-deliverable, limit, outbound-rate-limit (docs/x-outhooks/STATUS.md) |
| A plugin that calls `register_hook` after `register()` returns (`elasticsearch`) | Those hooks never run: v4 reads a plugin's hooks at load. Fix in the plugin, which also works on v3: register every hook in `register()` and have the hook return `next()` until its backend is ready. A native v4 plugin awaits its backend in `setup()`, which runs before the server listens |

## Behaviour changes

**Observability is built in.** v3 had no metrics or tracing. v4 serves Prometheus text at `/api/v1/metrics` (every
metric is listed in docs/METRICS.md) and, when `config/services` lists `@haraka/otel`, exports OpenTelemetry traces
of each session, transaction, hook and delivery over OTLP (`OTEL_EXPORTER_OTLP_ENDPOINT`). With that service on,
text log lines end in `trace_id=<32 hex>`, the session's trace id; v3 log parsers keep working as it is off by default.

**A plugin crash answers 4xx** (00 §9.1). In v3 a hook that threw synchronously continued as if it had called
`next()`, and an async rejection killed the worker. In v4 both answer 451 (421 at connect), are logged at crit and
counted in metrics. An `init_master`/`init_child` crash stops the boot with the plugin named. For an advisory plugin,
put `on_error=continue` on its config/plugins line to get v3's behaviour back:

```
dcc on_error=continue
```

The differential run found three third-party plugins that crash with their default config and so behave differently
(`dcc` without dccifd, `@mailprotector/haraka-plugin-secrets-manager`, `haraka-plugin-accounting-files`).

**v3's libraries are their 2.x line.** `connection.results` and `transaction.results` are `@haraka/results` 3, and a
plain plugin in `plugins/` that requires `haraka-net-utils`, `haraka-utils`, `haraka-config`, `haraka-dsn`,
`haraka-tld`, `haraka-results`, `haraka-notes`, `haraka-constants`, `haraka-email-message` or `haraka-message-stream`
without a copy of its own gets the `@haraka/*` module, with v3's callbacks kept (N37). It gets their fixes too:
`net_utils.ip_in_list` matches an IPv4-mapped address against IPv4 entries and honours `/0`, `parse_proxy_line` takes
only dotted-quad IPv4 and ports up to 65535, and `get_mx` fails on a temporary A/AAAA lookup error where it answered
no MX. Still different: `utils.to_object` throws a `TypeError` (was a string), `HostPool#probe_dead_host` returns a
promise, DSN objects refuse reply codes over three digits, `results.push()` onto a non-list value appends to it, and
`this.config` refuses an ES-module `.js` config file. npm plugins keep the library versions they depend on.

**Stricter SMTP** (build decisions B1–B4, docs/wp0/decisions-needed.md):

| | v3 | v4 |
|---|---|---|
| Commands sent after the end of DATA, before the reply | refused 503 | the same; pipelined commands run only after `BDAT n LAST` (B1) |
| A command line ending in a bare LF | accepted | `500 5.5.2` (B2); `smtp.ini [main] bare_lf=normalise` accepts it |
| A DATA line ending in CR CR LF (sSMTP + PHP 8) | one line end (#3682); `.<CR><CR><LF>` ends DATA | `451` and close; `bare_lf=normalise` makes a CR run before LF one line end, and `.<CR><CR><LF>` stays a content line `.` |
| A second MAIL inside a transaction | silently reset | `503` (B3) |
| Unknown MAIL/RCPT parameters | ignored | `555` (B4); a plugin that adds a parameter registers an SMTP extension |
| Replies | no enhanced status codes | RFC 3463 codes (`250 2.1.0 …`); the 250 after DATA no longer carries the queue id in parentheses |
| AUTH PLAIN/LOGIN | offered on private networks without TLS (flat_file) | only after TLS, everywhere |

**Bounces are RFC 3464 reports.** `config/outbound.bounce_message` is not read. The report gives each recipient
with the reason, as v3's `Reason:` line did (`<rcpt>: 550 No MX for example.com`), and the same reply in
`Diagnostic-Code`; a refusal from the remote server names it in `Remote-MTA` (N25). A legacy get_mx DENY bounces as
`No MX for <domain>`, as in v3.

**IMAP URLAUTH is off and BURL is not offered** (N16): `imap.ini [extensions] urlauth=true` turns URLAUTH on.

**Passwords never reach plugin notes.** v3 set `connection.notes.auth_passwd`; v4 does not. The native
`prevent_credential_leaks` asks the session instead. A v3 plugin that reads `notes.auth_passwd` sees nothing.

**Signals.** SIGHUP reloads the config (v3 flushed the temp-fail queue: use `POST /api/v1/queue/retry`). SIGTERM and
SIGINT drain gracefully; v3 drained on SIGTERM only as pid 1. SIGUSR2 restarts the workers one by one, as in v3.

**Removed:** INTERNALCMD (it ran any master method named over SMTP). `-l`, `-o`, `-p` (scaffolds a v4 TypeScript
plugin by default, or a v3 JS plugin with `--legacy`), `-t` (in-process plugin test runner for native and legacy
plugins), `--qlist`, `--qstat` and `--qunstick` remain; the queue flags call the admin API of the running server, so
`http.ini` must enable it.

**Plugin timeouts.** As in v3, a plugin's own timeout governs its hooks, also when it is longer than the phase
deadline (N28): `timeout_ms=` on its config/plugins line, else (legacy plugins) v3's `<name>.timeout` or the timeout its
`register()` sets. Other plugins get smtp.ini `[main] plugin_timeout`, else v3's `config/plugin_timeout`, else 30 s.
A timeout of 0 means no timeout of its own, as in v3; the phase deadline (`plugin_timeout`) still ends the hook.

**The iconv notice waits for the first message.** v3 printed `Using iconv-lite only. To support rare encodings: npm
install iconv` at startup, when haraka-email-message loaded. v4 loads that module with the first transaction, so the
line comes once per process with the first message; `haraka --version`, `--help`, `config check` and the queue flags
print nothing of the sort.

**Header folds stay as v3 kept them.** A message keeps the header folds it arrived with, unless a plugin replaces that
field. `transaction.header.get()` and `headers` give a v3 plugin the value as v3 did: folds as `\n` + WSP, ending in
`\n`; `get_decoded()` and `headers_decoded` have the line breaks removed and nothing appended, as in v3. A header a
plugin adds with `add_header`/`add_leading_header` keeps the folds it was given (a line break that is not a fold
becomes one, trailing line breaks go, as v3's `Header.add`).

## Config mapping

A v4 key set in its file or by a `HARAKA_*` env override wins over the v3 key mapped to it. v3 booleans keep v3's
reading: `true`, `yes`, `ok`, `enabled`, `on` and `1` are true, anything else is false.

| v3 | v4 |
|---|---|
| `smtp.ini [main] listen=ip:port,…`, `port`, `listen_host`, `smtps_port` | read as before when smtp.ini has no `[listener:<name>]` section: listeners `smtp`, `smtp-2`, …; the `smtps_port` one uses implicit TLS. Ports 587 and 465 require AUTH before MAIL, as in v3, now answered `530 5.7.0` (v3: `550`); a session a plugin made relaying (a `relay` ACL) sends there without AUTH, as in v3 (N24). `[listener:<name>]` sections set `auth` per listener (`optional` accepts mail without AUTH). New installs use `[listener:<name>] host=, port=, tls=none\|starttls\|implicit, auth=` (names scope plugins: `[listener:submission]` in config/plugins) |
| `smtp.ini [main] nodes` (default 1) | `nodes` (default 0: one process; `N`; `cpus`) |
| `smtp.ini [main] inactivity_timeout` (s) | read as `[main] idle_timeout` (`5m`) when that is unset; 0 is v3's 300 s |
| `smtp.ini [main] force_shutdown_timeout` (s) | read as `[main] drain_timeout` (`30s`) when that is unset |
| `smtp.ini [main] graceful_shutdown` | not read: SIGTERM and SIGINT always drain (see Signals) |
| `config/plugin_timeout` (s) | `smtp.ini [main] plugin_timeout`, which wins when both are set |
| `config/<name>.timeout` (s) | read as before: that plugin's deadline (`timeout_ms=` on its config/plugins line wins) |
| `config/host_list` | read by `rcpt_to.in_host_list` as before; without that plugin, `smtp.ini [main] host_list` or the directory's domains |
| `config/xclient.hosts` | read as before, beside `smtp.ini [xclient] hosts` |
| `connection.ini [main] spool_after`, `spool_dir` | read as before (default 25 MiB, -1 never, as haraka-message-stream 2.x); the spool file is encrypted and has no name on disk. `spool_dir` is also where LMTP-in spools messages past `deliver.ini max_in_memory` and where deliver copies a body it cannot re-read (v3's LMTP plugin buffered whole messages in memory) |
| `connection.ini [max] bytes` | read as `smtp.ini [main] max_message_bytes` (`25MB`; 0 no limit) when that is unset |
| `connection.ini [max] line_length`, `data_line_length` | read as before (512, 992): a longer command line gets `521` and a close; a longer DATA line is wrapped. `line_length` must be 512 to 65536: the line is held in memory |
| `connection.ini [headers] add_received`, `clean_auth_results`, `max_received` | read as `smtp.ini [headers] add_received`, `clean_auth_results`, `[main] max_received` when those are unset |
| `connection.ini [headers] show_version` | `false`: the default banner is `ESMTP Haraka ready`; v4 shows no version number elsewhere |
| `connection.ini [message] greeting[]` | read as `smtp.ini [main] banner` (`ESMTP <first line>`, further lines as they are) when that is unset |
| `connection.ini [message] helo`, `close`, `[uuid] banner_chars` | read as before (EHLO/HELO text, QUIT text, session id characters after the banner) |
| `connection.ini [main] smtp_utf8`, `[headers] max_lines`, `[max] mime_parts`, `[uuid] deny_chars` | not read; SMTPUTF8 is always offered, and at most 1 MiB of header block is parsed (the rest is body) |
| `tls.ini` | `tls.ini [main] key, cert, min_version` (PEM files in config/), `ocsp_stapling` (v3 `requestOCSP`, `enableOCSPStapling` when unset; certificates without an OCSP URL, such as Let's Encrypt's since 2025, staple nothing) |
| `http.ini listen` + express | `http.ini [main] host, port, tls` and the admin token in `[admin] token`. A v3 install (no `config/services`) starts no HTTP listener, as v3 without `http.ini`; `[main] enabled=true` turns the admin API on (N30) |
| `outbound.ini` | `outbound.ini` (v4 keys: see packages/services/outbound); the v3 queue dir is read in place. v3 keys are read when the v4 key is unset: `disabled` (`[main] enabled`), `tls=none\|opportunistic\|required\|verified` (`[tls] mode`, `verified` is `verify`; it wins over `enable_tls`), `enable_tls=false` (`[tls] mode=none`), tls.ini `[outbound] no_tls_hosts`, `force_tls_hosts` (else `[main] force_tls_hosts`; `[tls] no_tls_domains` and `no_tls_hosts`, `verify_domains` and `verify_hosts`: matched by recipient domain, MX name or address as v3 did), tls.ini `[outbound] key`, `cert` (`[tls] key`, `cert`: the client certificate; tls.ini `[main]`'s is not sent, nor are `mutual_tls`, `mutual_auth_hosts` read, N42), a v3 `get_mx` answer's `tls` (that MX's `[tls] mode`; the lists win), `concurrency_max` (`max_connections`), `inet_prefer=v4\|v6` (`address_preference`), `connect_timeout` and `pool_timeout` (s; `[timeouts] connect`, `[pool] idle`), `temp_fail_intervals` (`none`: no retry) and `maxTempFailures` (`[retry] schedule`). Not read: `received_header` (v4 outbound adds no Received), `always_split`, `pool_concurrency_max` |
| `log.ini [main] level`, `format` | the same keys, in any case as in v3; `format=default` is `text` |
| `smtp_forward.ini`, `smtp_proxy.ini`, `lmtp.ini`, `auth_flat_file.ini`, `toobusy.maxlag`, `tarpit.ini`, `delay_deny.ini`, `data.signatures`, `block_me.*`, `qmail-queue.*`, `quarantine.ini` | unchanged |

## Queue operations

| v3 | v4 (the flags call the admin API: `http.ini`, bearer token `[admin] token`) |
|---|---|
| `haraka --qlist` | same, or `GET /api/v1/queue` |
| `haraka --qstat` | same (JSON), or `GET /api/v1/queue/stats` |
| `haraka --qunstick [domain]` | same, or `POST /api/v1/queue/retry?domain=<domain>` |
| `STATUS QUEUE …` over SMTP | the native `status` plugin, for clients on the same host |
