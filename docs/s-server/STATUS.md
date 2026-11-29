# s-server STATUS

Branch `s-server`. Owns packages/haraka, packages/queue (implementation), packages/deliver, examples/**,
bench/**/v4*, conformance/server/**. Decisions: [DECISIONS.md](DECISIONS.md). Requests: [requests.md](requests.md).

## Done (milestone 1: running server, service/HTTP contract)

- `createServer()` (library mode and the daemon's core): config (dir or objects), log.ini, services registry
  (injected services, metrics, DNS, clock, queue store, store service from injected drivers), plugins (native by value
  or file, v3 plain and package plugins through the legacy stage), native `setup()` (services, extension points,
  shutdown steps), the kernel over `HarakaHooks`, `init_master`/`init_child`, service composition from
  `config/services`, `listen()`, `inject()`, `health()`, `explain()`, `reload()`, `drain()`, `close()`.
- SMTP session (`src/smtp/session.ts`): @haraka/smtp engine + @haraka/wire + core kernel. connect_init →
  lookup_rdns → connect → banner (v3 LOOP on refusal), HELO/EHLO + `capabilities`, MAIL/RCPT/rcpt_ok/DATA/BDAT,
  data_post, queue/queue_outbound providers with the core queue default, queue_ok, RSET/NOOP/VRFY/QUIT,
  unrecognized_command (also v3 plugins answering through `connection.respond`), STARTTLS (TLS facts reach the
  session through an engine wrapper), AUTH through `saslServiceRef` (PLAIN/LOGIN/... as the SASL service offers),
  `auth` hook, submission `auth=required`, XCLIENT from trusted peers, PROXY v1/v2 listeners, implicit TLS.
- Reply mapper (`src/smtp/replies.ts`): legacy verdicts through smtp's v3 table (DSN objects, oddities), native
  decisions with their own codes, undecided = the table's CONT cell.
- Compat Connection/Transaction as a view over the v4 session state (`src/legacy/compat.ts`): shared notes and
  haraka-results, v3 header API and message_stream over the one v4 header list and body, `auth_results()`.
- Relay rules: directory (`directoryServiceRef`) or `smtp.ini host_list`; authenticated sessions relay.
- Received and Authentication-Results headers; log IDs (`[conn]`/`[conn.n]` on every session line; scope markers
  outside sessions).
- CLI `haraka -c <dir>`, `haraka config check`, `haraka explain <id>`; supervisor (reusePort on Linux, cluster RR
  elsewhere, restart with backoff, SIGTERM drain, SIGHUP reload).
- Shared HTTP(S) listener (WHATWG Request/Response, longest-prefix mounts, operator token) and the admin API core
  (`/api/v1` livez, readyz, metrics, explain, queue list/get/stats/retry/suspend/delete).

## In progress

- Queue FS store (packages/queue, sub-worker `queue-fs`), deliver step + LMTP-in (packages/deliver, sub-worker
  `deliver`), `npm run dev:suite` + examples/suite, bench v4 target, crash injection, org plugin suites through the
  real server.

## Numbers

- packages/haraka: 50 tests; coverage 99.1 lines / 97.4 branches / 95.8 functions.

## Gaps

- Bodies are not spooled to disk; v3 `transaction.body` (parsed MIME body), attachment hooks and body filters are
  not wired for legacy plugins; `body_filter` and `rcpt_rewrite` are not run yet.
- The kernel's cross-plugin legacy `deny` detour does not run (each v3 plugin is its own kernel entry).
- Metrics are per worker; in reusePort mode a scrape sees one worker.
- `user` HTTP mounts are not authenticated by the server (the mount does it until s-auth provides a check).
- A plain v3 plugin's `server` global is @haraka/legacy's registry server object, one per process.

## Re-run

```sh
npm ci
node --test packages/haraka/test/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/haraka/src/**' packages/haraka/test/*.test.ts
node packages/haraka/src/cli.ts -c <dir>          # the daemon
node packages/haraka/src/cli.ts config check -c <dir>
```
