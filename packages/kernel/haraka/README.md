# haraka

The Haraka v4 server: the `haraka` CLI daemon, the `createServer()` library entry, and the plugin-author entry point
(`import { definePlugin, reject } from 'haraka'`). It composes every other package into one server process (or a
supervisor plus `nodes` workers) and runs the SMTP session itself.

## What it does

- `createServer(options)`: loads config (a directory with watching, or plain objects in library mode), `log.ini`, the
  service registry (injected services, metrics, DNS, clock, the queue store), plugins (native by value or by name,
  v3 plain and npm plugins through `@haraka/legacy`), native `setup()`, the kernel over `HarakaHooks`,
  `init_master`/`init_child`, then the services listed in `config/services`, in order. A plugin's config is its
  definition's file through its schema plus the ini's `[policy]` rules (`pluginConfig` in `src/plugin-config.ts`);
  `followConfig` keeps a kernel binding on the file's latest snapshot.
- Built-in services: `smtp` (the SMTP listeners), `store` (`store.ini`: mail store, blob store, search index,
  change notifier, groupware store and the sharing service `sharingServiceRef` (`haraka store verify [--repair]` checks accounts and the share index over `POST /api/v1/store/verify`) with `store.ini [sharing]`, its share index in `sharing.sqlite` on SQLite; Postgres + S3 for a cluster), `deliver` (the local delivery step, optional LMTP-in) and `outbound` (`@haraka/outbound`). Any other
  `config/services` line names a package whose `service` (or default) export is a `ServiceFactory`.
- SMTP session over `@haraka/smtp`, `@haraka/wire` and the kernel: connect_init → lookup_rdns → connect → banner,
  HELO/EHLO and `capabilities`, MAIL, RCPT, rcpt_ok, DATA/BDAT, data_post, `queue`/`queue_outbound` (default: enqueue
  local recipients as class `local`, others as `remote`), queue_ok, RSET, NOOP, VRFY, QUIT, `unrecognized_command`,
  STARTTLS, AUTH through `saslServiceRef` and the `auth` hook, submission `auth=required`, XCLIENT from trusted peers,
  PROXY v1/v2, implicit TLS, SRS bounce reversal, the ban check at connect (421 4.7.0).
- Reply mapping: v3 verdicts through `@haraka/smtp`'s v3 reply table, native decisions with their own codes.
- Compat `Connection`/`Transaction` as a view over the v4 session for v3 plugins (shared notes and results, the v3
  header API and `message_stream`), and `outbound.send_email` for v3 plugins into the v4 queue.
- Relay rules from the directory (`directoryServiceRef`) or `smtp.ini [main] host_list`; authenticated sessions relay.
- Backscatter rule (docs/x-backscatter): on sessions that do not relay, RCPT to a local address is refused when the
  delivery step's check (`recipientCheckRef`) says delivery would refuse it (disabled mailbox, alias loop, full
  mailbox), and the end of DATA of a one-recipient local message is refused for the message size against the quota and
  the recipient's Sieve `reject`/`ereject`. After data_post the sender verdict (`sender_auth` note: authenticated,
  relaying, SPF pass or aligned DKIM pass) goes into the transaction notes; for an unverified sender `NOTIFY=SUCCESS`
  is removed and `RET=FULL` becomes `HDRS`. A bounce to an SRS address made for an unverified sender is refused (550
  5.7.1) unless `outbound.ini [dsn] unverified = send`.
- Submission sender check (SH35, `@haraka/store` `checkSubmission`, the rule JMAP uses): on listeners with
  `sender_check`, an authenticated session's MAIL FROM, From and Sender must be its own addresses or those of accounts
  it holds a send right for (550 5.7.1); sending on behalf adds `Sender:` naming the user when absent.
- Adds Received and Authentication-Results headers; every session line carries `[conn]`/`[conn.n]`.
- The shared HTTP(S) listener: WHATWG Request/Response, longest-prefix mounts, WebSocket upgrades, the operator token
  for `operator` mounts.
- Admin API core under `/api/v1`: `livez`, `readyz`, `metrics` (Prometheus; with `nodes` > 0 the supervisor aggregates snapshots across all ready workers over IPC so scrapes see server-wide totals even under SO_REUSEPORT; every metric is listed in docs/METRICS.md), `explain/:id`, `queue`, `queue/stats`,
  `queue/:id` (get, delete), `queue/retry`, `queue/suspend`; more routes through `adminRoutesExtensionPoint`.
- Supervisor for `nodes` > 0: SO_REUSEPORT workers on Linux, cluster round-robin elsewhere, restart with backoff,
  SIGTERM drain, SIGHUP reload (held for a starting worker until it reports ready), SIGUSR2 rolling restart. Every TCP
  listener (the protocol listeners and the shared HTTP listener) binds through `@haraka/wire` `listenTcp`, so each
  worker binds every port. With `store` in `services`, the supervisor runs the SQLite store processes and the hub of
  the `in-process` notifier once; the workers connect to them (`startSharedStore`). `driver = memory` and
  `[processes] count = 0` are refused with `nodes` > 0. Each worker's FS queue is a partition: it leases and watches
  only the items whose id hashes to it (`@haraka/queue` `partition`). Workers run with `--max-semi-space-size=8`
  unless the operator's flags or `NODE_OPTIONS` set it (docs/p-perf/DECISIONS.md P17).
- Crash containment: a plugin crash is a 4xx; an unhandled rejection is logged at crit and counted
  (`haraka_unhandled_rejections_total`); an uncaught exception exits for the supervisor to restart.
- Drain order: protocol services drain beside their listeners (SMTP 421, IMAP/ManageSieve BYE), the rest in reverse
  start order.
- Built-in native plugins, loaded when `config/plugins` names them: `dkim_sign`, the `@haraka/mailauth` checks,
  `rspamd`, `rspamd_learn`, `clamav`, `milter`, `policy`, `mtahooks`, and `@haraka/plugin-bundled`.
  `@haraka/mailauth` is imported only when one of its plugins is named.

## Public API

- `createServer(options)` → `Server` (`listen`, `listeners`, `http`, `services`, `inject`, `reload`, `health`,
  `explain`, `drain`, `close`). Options: `config`, `plugins`, `external`, `services`, `env`, `log`, `queue`, `store`,
  `signal`.
- Plugin authoring: `definePlugin`, `defineCheck`, `definePolicy` bound to `HarakaHooks`/`HarakaNeeds` (config as a
  bare shape or any Standard Schema), `schema`, and everything from `@haraka/core` re-exported.
- Service contract (`service.ts`): `ServiceFactory`, `ServiceContext`, `HarakaService`, `TcpMount`, `ListenSpec`,
  `HttpMount`, `HttpClient`, `ServiceHealth`. The shared HTTP listener bounds every request body: `HttpMount.maxBodyBytes`
  (default 1 MiB, `DEFAULT_MAX_BODY` in `http.ts`); above it the client gets 413. The longest matching prefix wins; an
  `HttpMount.exact` mount matches only its own path (the webmail's `/`).
- `httpDispatchRef` (`haraka.http`, `HttpDispatch`): a request through the shared listener's routing and credential
  checks without a socket (the MCP operator tools call the admin API with it).
- `adminRoutesExtensionPoint`, `AdminRoute`; the server publishes `storeDriversExtensionPoint` (`@haraka/store`) for
  plugins (`extends: ['haraka']`) adding store drivers; `systemResolver`, and the types `CreateServerOptions`, `Server`,
  `HealthReport`, `Explanation`, `InjectedConnection`, `HarakaHooks`, `HarakaNeeds`.
- CLI (`src/cli.ts`, bin `haraka`):

```
haraka -c <dir>                 run the server (config in <dir>/config, else <dir>; a missing <dir> is an error)
haraka config check [-c <dir>]  validate the configuration (a missing directory, or one without config files, fails)
haraka explain <id> [-c <dir>]  every decision and change for a transaction or queue id
haraka mcp [-c <dir>]           MCP operator tools over stdio (HARAKA_TOKEN, or HARAKA_USER/HARAKA_PASSWORD)
haraka auth -c <dir> <command>  users, domains, aliases, passwords (a bad command opens nothing)
haraka blob verify|repair|rebuild <dir>
haraka quickstart <domain>      write a working suite install (@haraka/bundle)
haraka -l | -o | -p <name> | -t <plugin|all> | --qlist | --qstat | --qunstick [domain]   v3 compatibility
```

## Configuration

| File | Keys (defaults) |
| --- | --- |
| `config/services` | service list in start order; default `smtp` and `outbound` (v3's pair; library mode: `smtp`) |
| `config/plugins` | plugin list with scopes (see `@haraka/core`) |
| `config/me` | server name; default the host name |
| `smtp.ini [main]` | `nodes` (`0`; N or `cpus`), `drain_timeout` (30s), `max_message_bytes` (25MB), `max_message_memory` (512MB: in-memory bodies of all SMTP sessions of a process; past it a body moves to its spool file, or with spooling off gets 452 4.3.1), `max_received` (100), `max_recipients` (1000 per transaction, then 452 4.5.3; 0 no limit), `banner`, `host_list`, `plugin_timeout` (30s; the deadline of plugins without their own `timeout_ms=` or v3 `<name>.timeout`; v3's `config/plugin_timeout` when unset), `bare_lf` (`reject`; `normalise`), `max_errors` (10), `early_talker_delay` (0ms), `idle_timeout` (5m), `explain_keep` (10000); each read from its v3 key when unset (v3-to-v4.md, Config mapping); v3's `listen`, `port`, `listen_host`, `smtps_port` when no listener section exists (ports 587 and 465 get `auth = required`, as v3 required it there; no `sender_check`) |
| `smtp.ini [listener:<name>]` | `host` (`0.0.0.0`; a comma-separated list binds each address on one port), `port`, `tls` (`starttls`; `none`, `implicit`), `auth` (`optional`; `none`, `required`: MAIL needs AUTH, or relaying granted by a plugin, RFC 6409 §4.3), `sender_check` (unset: on when `auth = required`), `proxy` (false), `proxy_trusted`, `max_connections` (2000; 0 no cap), `max_connections_per_ip` (100, IPv6 by /64; 0 no cap; over it: 421); default one `smtp` listener on 25 |
| `smtp.ini [headers]` | `add_received` (true), `clean_auth_results` (true) |
| `smtp.ini [xclient]` | `hosts` (CIDRs); also v3's `config/xclient.hosts` |
| `connection.ini [main]` | v3's `spool_after` (25 MiB; -1 never): past it a body moves to a spool file, encrypted (AES-256-GCM, a key per transaction held only in memory) and unlinked as soon as it is open; `spool_dir` (the OS temp directory; also where LMTP-in spools and deliver copies a body it cannot re-read). While the spool is more than 1 MiB behind the client, the session stops reading its socket; a spool write failure gets 452 4.3.1 |
| `connection.ini` (v3) | `[max] line_length` (512; 512 to 65536: longer command lines get 521 and a close), `data_line_length` (992: longer DATA lines are wrapped), `[message] helo`, `close` (the EHLO and QUIT texts), `[uuid] banner_chars` (0: characters of the session id after the banner); `[max] bytes`, `[message] greeting[]` and `[headers]` `add_received`, `clean_auth_results`, `max_received`, `show_version` stand for the smtp.ini keys they map to |
| `tls.ini [main]` | `key` (`tls_key.pem`), `cert` (`tls_cert.pem`), `min_version` (`TLSv1.2`), `ocsp_stapling` (false: staple the OCSP response of a certificate that names a responder, on every TLS listener and HTTPS; v3 `requestOCSP`) |
| `http.ini` | `[main] enabled` (true; false in a v3 install, a daemon without `config/services`), `host` (`127.0.0.1`; a list as for listeners), `port` (8080), `tls` (false), `access_log` (false: one line per request under its connection id), `max_connections` (2000), `max_connections_per_ip` (500, IPv6 by /64; over it the connection is closed; trusted proxies are exempt), `trusted_proxies` (empty: proxy headers ignored; CIDRs of reverse proxies whose header names the client, read right to left, one hop per trusted proxy: auth throttling, bans, rate limits, logs and the TLS state use that client), `proxy_header` (`x-forwarded-for` with `X-Forwarded-Proto`, or `forwarded`, RFC 7239; the other is ignored); request bodies above a mount's `maxBodyBytes` (1 MiB default) get 413; `[admin] token` (empty: the daemon keeps one in `<root>/admin.token`, mode 0600, made at first start; the CLI reads it; library mode makes one per process, `Server.adminToken`); every response carries `nosniff` and `X-Frame-Options: DENY` unless the mount sets its own |
| `queue.ini [main]` | `dir` (`queue`), `fsync` (true; false logs a warning at start, docs/guide Durability) |
| `otel.ini` | Only read by the opt-in `@haraka/otel` service (`config/services`; docs/METRICS.md lists the native metrics): `[main] sample_ratio` (1) |
| `log.ini [main]` | `level` (`info`), `format` (`text`; `json`, `logfmt`; v3's `default` is `text`; v3 values in any case), `timestamps` (false; text lines start with the ISO time) |
| `store.ini [main]` | see `@haraka/store`. `driver`: `sqlite`, `postgres`, `memory`; `blob`: `fs`, `pack`, `s3`, `memory`; `search`: `fts5`, `fts5-inline`, `postgres`, `none`; `notifier`: `in-process`, `postgres`; any other name: a driver a plugin registered through `storeDriversExtensionPoint`, given its own `[<name>]` section |
| `store.ini` driver sections | `[sqlite] dir` (`store/accounts`), `fullfsync`; `[fs] dir` (`store/blobs`); `[pack]`; `[search] dir` (`store/search`), `url` (default `[postgres] url`), `schema` (`haraka_search`), `ranking` (`tsvector`; `bm25`); `[postgres] url`, `schema` (`haraka_store`), `pool_max` (10), `channel` (`haraka_store`); `[s3] endpoint`, `bucket`, `region` (`us-east-1`), `access_key_id`, `secret_access_key`, `session_token`, `prefix`, `force_path_style` (false), `spool_dir` |
| `deliver.ini` | `[main] concurrency` (32), `direct_local` (false), `max_in_memory` (1MB: messages up to it are held in memory and stored in one RPC; larger ones are streamed from the queue file or spool, and Sieve reads them through that stream), `max_expansion` (10000), `[srs] secret`, `[vacation] unverified` (`inherit`\|`drop`\|`send`), optional `[listener:lmtp]` |
| `arc.ini [seal]` | `enabled` (true), `domain` (unset: nothing is sealed), `authserv_id` (`config/me`), `timeout` (`20s`): the deliver service seals every alias, list and Sieve redirect copy with ARC as `domain`, signed with its first DKIM key (`@haraka/mailauth` `createArcSealer`; the `[main]`/`[skip]` keys are the `arc` check's) |
| `dav.ini` | groupware limits and default collection names (see `@haraka/dav`) |

Keys loaded through a schema can be overridden by `HARAKA_<FILE>__<SECTION>__<KEY>` (daemon; library mode with
`env: true`). `[listener:*]` sections and `config/services`, `plugins`, `me` are read raw. Every service's
`[listener:<name>]` (imap, pop3, managesieve, lmtp, ...) takes `host`, `port`, `tls`, `proxy_trusted`, `protocol`,
`max_connections` (2000) and `max_connections_per_ip` (100, IPv6 by /64); over a cap the protocol's refusal is sent.

## Standards

RFC 5321 and the SMTP extensions of `@haraka/smtp`; RFC 6409 (submission, `auth=required`), RFC 8314 (implicit
TLS), RFC 4954 (AUTH), RFC 8601 (Authentication-Results), Postfix XCLIENT, the PROXY protocol, RFC 6455 upgrades on the
HTTP listener.

## Depends on / used by

- Depends on: `@haraka/core`, `settings`, `wire`, `smtp`, `queue`, `store`, `store-sqlite`, `store-postgres`, `blob-fs`,
  `blob-pack`, `blob-s3`, `search-fts5`, `search-postgres`, `message-index`, `groupware`, `dav`, `deliver`, `outbound`, `auth`, `ban`, `sieve`, `legacy`,
  `mailauth`, `rspamd`, `clamav`, `external`, `plugin-bundled`, `imap` (hook types), `bundle` (quickstart); the 2.x
  line of v3's libraries: `@haraka/constants`, `@haraka/net-utils`, `@haraka/notes`, `@haraka/results`, `@haraka/utils`.
- Used by: every service package imports its service types (`imap`, `pop3`, `managesieve`, `jmap`, `dav`, `webmail`,
  `outbound`, `autoconfig`, `onboard`, `admin-ui`, `bundle`).

## Tests

```sh
node --test 'packages/kernel/haraka/test/**/*.test.ts'
npm run conformance:server-crash   # plugin crashes against the real CLI process
npm run bench:v4                   # v4/v3 ratios against Haraka v3.4.2 (bench/v3)
npm run dev:suite                  # run examples/suite
```

## Limits and gaps

- `body_filter` and `rcpt_rewrite` are declared hooks the session does not run yet,
  and v3's parsed `transaction.body` and attachment hooks are not wired for v3 plugins.
- The cross-plugin legacy `deny` detour does not run (each v3 plugin is its own kernel entry).
- With `nodes` > 0 each worker runs its own KV and bans (metrics are aggregated across ready workers by the supervisor over IPC), and forks its own FTS5 process to answer searches;
  with store-sqlite, `search = fts5` and the `in-process` notifier the supervisor does the indexing (one FTS5
  process, kicked by the notifier hub).
- A plain v3 plugin's `server` global is one object per process.

Details: [docs/s-server/STATUS.md](../../../docs/s-server/STATUS.md), [docs/s-server/DECISIONS.md](../../../docs/s-server/DECISIONS.md),
[docs/wp0/README.md](../../../docs/wp0/README.md), [v3-to-v4.md](v3-to-v4.md) (upgrading from v3), [internals-v3-to-v4.md](internals-v3-to-v4.md) (v3 code → v4 code).
