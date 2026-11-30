# x-parity STATUS

Branch `x-parity`. Owns packages/legacy (compat gaps), packages/plugin-bundled, docs/x-parity. With the parent's
permission, small compat edits in packages/haraka (legacy loader, deny params, message_stream.unpipe, XCLIENT) and
packages/core (resolver fallback dirs, Node builtins). Decisions: [DECISIONS.md](DECISIONS.md). The table:
[parity.md](parity.md). Requests: [requests.md](requests.md).

## Done

- Parity table for every v3 bundled plugin, the 27 plugins installed with v3, 22 third-party npm plugins and the core
  features (CLI, STATUS, INTERNALCMD, signals, HTTP).
- v4 ships the v3 bundled plugins unmodified; an unchanged config/plugins loads them (core `fallbackDirs`).
- Proven through createServer over TCP: block_me, data.signatures, delay_deny, prevent_credential_leaks (notes),
  process_title, rcpt_to.in_host_list, record_envelope_addresses, tarpit, queue/{deliver,discard,lmtp,qmail-queue,
  quarantine,test}, scoped package names, an install's own copy winning, v3 plugin timeouts.
- Compat fixes: subdirectory and scoped plugin names; v3 core deps for plain plugins in a v4 install root;
  `haraka-config` from the install or @haraka/legacy; `next()` extra args (known-senders tempfailed every message);
  `message_stream.unpipe` (spamassassin killed the process); `deny` hook params (delay_deny); `<name>.timeout`.
- Native `@haraka/plugin-bundled`: `toobusy`, `status`, notices for `tls`, `xclient`, `reseed_rng`, `profile`.
- XCLIENT: honours `config/xclient.hosts`; recomputes local/private flags for the new client address (they kept the
  proxy's, so a remote client behind a local proxy looked local).
- Differential harness v3.4.2 vs v4 CLI (`docs/x-parity/harness`).

- Batch 2, native and tested through createServer: `queue/smtp_forward`, `queue/smtp_proxy`, `queue/lmtp`,
  `auth/flat_file`, `prevent_credential_leaks` (session credential probe). An install's own plugin file wins over a
  built-in.

- Batch 3: v3 smtp.ini `listen`/`port`/`listen_host`/`smtps_port`; CLI `-l`, `-o`, `--qlist`, `--qstat`,
  `--qunstick` (admin API); SIGUSR2 rolling worker restart; docs/guide/upgrading-from-v3.md.

- Batch 4: v3 renamed plugin names (dnsbl → dns-list, …); native `auth/auth_proxy`, `auth/auth_bridge`.

- Batch 5: packages/haraka function coverage up (real tests: daemon signal handlers, supervisor kill after drain,
  CLI default io, message_stream errors/backpressure); native `auth/auth_vpopmaild`; smtp_forward `get_mx` routes;
  haraka-tld readiness race fixed.

## Gaps (next)

- CLI `-t` (test one plugin) and `-p` (scaffold).
- Documented, not planned: `queue/smtp_bridge` (needs the client's password), vpopmaild CRAM-MD5, legacy `server.http.app` (express), INTERNALCMD, LMTP over a unix socket.

## Numbers

- packages/legacy tests pass (parity.test.ts 15). packages/plugin-bundled: 32 tests, 100% lines/branches/functions.
- Harness: org plugins 26/27 same as v3 (dcc differs by crash policy); third-party 12 same, 6 fail in both, 1 better,
  3 differ by crash policy.

## Re-run

```sh
node --test packages/legacy/test/parity.test.ts packages/plugin-bundled/test/*.test.ts
# differential run (needs bench/v3 installed and an npm root with the plugins, see harness/run.ts)
(cd bench/v3 && npm ci --ignore-scripts)
node docs/x-parity/harness/run.ts /tmp/haraka-x-parity-npm
```
