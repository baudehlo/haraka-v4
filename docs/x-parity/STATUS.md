# x-parity STATUS

Branch `x-parity`. Owns packages/kernel/legacy (compat gaps), plugins/plugin-bundled, docs/x-parity. With the parent's
permission, small compat edits in packages/kernel/haraka (legacy loader, deny params, message_stream.unpipe, XCLIENT) and
packages/kernel/core (resolver fallback dirs, Node builtins). Decisions: [DECISIONS.md](DECISIONS.md). The table:
[parity.md](parity.md). Requests: [requests.md](requests.md).

## Done

- Parity table for every v3 bundled plugin, the 27 plugins installed with v3, 22 third-party npm plugins and the core
  features (CLI, STATUS, INTERNALCMD, signals, HTTP).
- v4 ships the v3 bundled plugins unmodified; an unchanged config/plugins loads them (core `fallbackDirs`).
- Proven through createServer over TCP: block_me, data.signatures, delay_deny, an install copy of prevent_credential_leaks,
  process_title, rcpt_to.in_host_list, record_envelope_addresses, tarpit, queue/{deliver,discard,qmail-queue,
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
  `--qunstick` (admin API); SIGUSR2 rolling worker restart; packages/kernel/haraka/v3-to-v4.md.
- Batch 4: v3 renamed plugin names (dnsbl → dns-list, …); native `auth/auth_proxy`, `auth/auth_bridge`.
- Batch 5: packages/kernel/haraka function coverage up (real tests: daemon signal handlers, supervisor kill after drain,
  CLI default io, message_stream errors/backpressure); native `auth/auth_vpopmaild`; smtp_forward `get_mx` routes;
  haraka-tld readiness race fixed.

## Gaps

No operator-facing gap is open beyond these, each recorded in parity.md:

- Not ported by design: `queue/smtp_bridge` (it relays with the client's password, which v4 does not keep), vpopmaild's
  `sysadmin` CRAM-MD5, INTERNALCMD (it ran any master method named over SMTP).
- Not built: LMTP to a unix socket (`lmtp.ini path=`; use LMTP over TCP), `haraka -t` (test one plugin) and `-p`
  (scaffold), `server.http.app` (express) for legacy plugins (native plugins use the admin route extension point).
- v4 behaviour changes an operator must know: packages/kernel/haraka/v3-to-v4.md (crash → 4xx, `init_*` crash stops the
  boot, SMTP strictness B1–B4, SIGHUP reloads config, AUTH PLAIN/LOGIN only after TLS).

## Numbers (last full `npm run ci`, b30521b)

- 4396 tests pass. plugins/plugin-bundled 100 / 99.75 / 100 (lines/branches/functions); packages/kernel/legacy
  99.72 / 98.18 / 100; packages/kernel/haraka 99.76 / 97.59 / 97.66.
- Differential harness (v3.4.2 vs the v4 CLI, docs/x-parity/harness/results.json): 44 of 49 npm plugins answer with
  v3's reply codes; the 5 others differ by the v4 crash policy or run better in v4 (parity.md explains each).

## Re-run

```sh
node --test packages/kernel/legacy/test/parity.test.ts plugins/plugin-bundled/test/*.test.ts
# differential run: bench/v3 installed, and an npm root holding the plugins of harness/plugins.json
(cd bench/v3 && npm ci --ignore-scripts)
mkdir -p /tmp/haraka-x-parity-npm && (cd /tmp/haraka-x-parity-npm && npm init -y >/dev/null && npm install --ignore-scripts <packages>)
node docs/x-parity/harness/run.ts /tmp/haraka-x-parity-npm && npx biome format --write docs/x-parity/harness
```
