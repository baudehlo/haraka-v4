# s-outbound STATUS

Branch `s-outbound`. Package `@haraka/outbound` (`packages/services/outbound`); test peers `conformance/outbound`. Decisions:
[DECISIONS.md](DECISIONS.md); requests to other owners: [requests.md](requests.md).

## Done

- **Service**: `outboundService()` is a `ServiceFactory` over `queueStoreRef` + `dnsServiceRef` (KV, clock optional);
  reads `outbound.ini` (`outboundConfigShape`, every key defaulted), provides `tlsReportsServiceRef`, `start`/`drain`/
  `health`. Hook table for s-server: `outboundHookTable` + `deliveryContext` (`ctx.delivery`, logs bound to `queue_id`,
  `trace_id`, original `txn_id`, `tenant`). Core gained `ContextView.delivery` / `HookContext.delivery` (changes.md row).
- **MX** (`mx.ts`): preference order with random ties, Null MX (556 5.1.10), implicit MX, NXDOMAIN bounce, every other
  DNS error (even a throwing resolver) a defer (#3516), address literals, IPv4/IPv6 order (`address_preference`),
  local-address MX filtered (`local_mx_ok`).
- **SMTP client** (`client.ts`) on `@haraka/smtp`'s client engine over `@haraka/wire` (`WireDriver.connect` with
  `servername`/`localAddress`): EHLO → HELO fallback, LHLO, PIPELINING groups (MAIL+RCPT+DATA), STARTTLS + re-EHLO,
  AUTH PLAIN/LOGIN, SIZE/8BITMIME/SMTPUTF8/DSN/REQUIRETLS parameters via `mailParams`/`rcptParams`, RFC 2920 empty
  message after all RCPTs fail, per-stage timeouts (RFC 5321 §4.5.3.2).
- **Transport** (`transport.ts`): every MX, every address; connection failures move on, transaction replies are final;
  LMTP mode; per-recipient outcomes; `DeliveryReport`; TLS attempts per session.
- **Pools** (`pool.ts`): RSET on checkout, `max_messages`, idle QUIT; reuse only when the next message's TLS policy is
  met.
- **Scheduler** (`runner.ts`): per-destination leasing with slots reserved across destinations; `max_per_destination`,
  `max_connections`, per-class limits (`dsn`, `report`); throttle halves a destination's limit, successes restore it;
  `onReady` wake-ups plus a poll; drain with deadline; crash → defer → quarantine after N.
- **Retries** (`classify.ts`): data rules → classes (greylist, throttle, dns, connection, timeout, tls, protocol,
  transient, permanent); schedule with `*n` repeats, jitter, class minimums, max age; expiry bounces 5.4.7 with the last
  error.
- **Hooks**: `send_email` (accept / DELAY → `delayed` / tempfail), `route`, `get_mx` (hosts, reject, tempfail),
  `tls_policy`, `deferred` (explicit `discard`), `bounce`, `delivered`, `delayed`; one terminal event per recipient
  group per attempt (WP0 `AttemptEnd`), tested.
- **DSNs** (`dsn.ts`): RFC 3464 / RFC 6522 / RFC 6533, RET FULL/HDRS, ENVID, ORCPT, Remote-MTA and Diagnostic-Code only
  for remote replies, header injection stripped; NOTIFY handling; one delay DSN per recipient after `delay_notice`;
  `relayed` success DSN to peers without DSN; null-sender mail never bounced; DSNs queued as class `dsn`.
- **TLS policy** (`tls-policy.ts`, `mta-sts.ts`, `tls-rpt.ts`): opportunistic / verify / MTA-STS / REQUIRETLS, strictest
  wins; cleartext fallback for opportunistic; MTA-STS discovery (TXT id, HTTPS fetch through the DNS seam, verified
  cert, no redirects, 64 KiB, cache in KV or memory, cached policy survives TXT/fetch failure), enforce filters MX,
  testing reports only; REQUIRETLS needs MTA-STS enforce for DNS routes and a hop offering REQUIRETLS (5.7.30);
  TLS-RPT collector with RFC 8460 JSON reports.
- **DANE** (RFC 7672): `stubResolver` (DNS wire format, UDP/TCP, AD bit) against a configured validating resolver;
  TLSA DANE-EE/DANE-TA matching (`matchTlsa`) on `TlsInfo.peerChain`; per-host policy, bogus hosts skipped; TLS-RPT
  `tlsa` policies. Test DNS server with AD/SERVFAIL/TC: `conformance/outbound/dns-server.ts`.
- **TLS-RPT sending** (RFC 8460 §5): daily, https POST and mailto, gzip (`sendTlsReports`, `[tls_rpt]`).
- **TLS-Required: No** (RFC 8689 §5) waives MTA-STS/DANE.
- **Smarthost**: `[relay]` host/port/AUTH/LMTP/implicit TLS (RFC 8314, port 465) for all remote mail; `route` per
  destination.
- **DSN signing**: with a `dkimKeyStoreRef` service, DSNs are DKIM-signed with the keys of `main.me`.
- **DKIM signing** (`src/dkim/`): native `dkimSignPlugin` on `queue_outbound`; RSA-SHA256 and Ed25519-SHA256 (RFC 8463)
  per key of the From (else envelope) domain; streaming body hash; simple/relaxed both ways; oversigning; `x=`; key
  stores: `dkimKeyStoreRef` service, `fileKeyStore` (`config/dkim/<domain>/<selector>.pem`), `memoryKeyStore`. Verified
  by mailauth (MIT, dev dependency only).
- **Observability**: `haraka:delivery:start` / `haraka:delivery:end` diagnostics channels; every line carries the queue
  id of a started delivery, checked with `tools/log-ids` (`test/log-ids.test.ts`), including reused connections.
- **Test peers** (`conformance/outbound`): `startSink` (scripted SMTP/LMTP receiver on the v4 server engine + wire
  driver, STARTTLS with a test CA, AUTH, DSN/REQUIRETLS, per-command replies, records messages, commands, connection
  peak), `zoneResolver` (fake DNS on the core DNS seam), `memoryQueue` (in-memory `QueueStore` keeping the lease and
  outcome rules). Test certificates in `conformance/outbound/fixtures` (CA + leaf, self-signed; valid to 2126).

## Numbers

- `packages/services/outbound/test` plus mailauth/rspamd/clamav/bench/kill-guard: 206 tests. Coverage of `packages/services/outbound/src`: 99.9 % lines, 98.0 % branches,
  98.9 % functions; `conformance/outbound`: 99.3 / 98.1 / 98.3.
- Real peers: every transport, TLS, pool, runner and service test runs against the v4 engine sink over TCP on
  127.0.0.1 (and ::1), ports 22000–22999; raw TCP peers for broken servers; a real HTTPS server for MTA-STS.

## Mail authentication (`@haraka/mailauth`, wave 2 s-mailauth task)

- Checks (`defineCheck`): `spf` (mail), `dkim`, `arc`, `dmarc` (data_post), on mailauth 8.1.0 with the core DNS seam;
  RFC 9989 DMARC with the Tree Walk (`sp=`, `np=`, `t=y`, relaxed alignment through Organizational Domains).
- `auth_results` phase policy: one Authentication-Results (RFC 8601) + Received-SPF; forged fields with our authserv-id
  removed.
- `junk` policy + `junkClassify` (`deliver_classify`): DMARC quarantine and Rspamd soft actions → the Junk mailbox.
- Tests (`plugins/mailauth/test`): messages signed with the outbound DKIM signer (RSA + Ed25519), ARC sets sealed with
  mailauth, DNS fixtures for SPF/DKIM/DMARC including SERVFAIL; 100 % lines, 96 % branches.

## Rspamd and ClamAV (`@haraka/rspamd`, `@haraka/clamav`)

- `rspamdCheck` (data_post, `/checkv2`), `rspamdLearn` (store `message_moved` → `/learnspam`/`/learnham`), `scan`,
  `learn`; `clamavCheck` (clamd INSTREAM, TCP or unix socket), `instream`.
- Black box, 2026-11-29 (`node conformance/mailauth/blackbox.ts`, Rspamd 4.3.1 + Redis 7 + ClamAV stable): EICAR →
  `Eicar-Signature`, rejected 554 by `clamav`; GTUBE → Rspamd `reject`, rejected 550 by `rspamd`; a clean message →
  ClamAV clean (Rspamd `soft_reject`, score 11.8, from the container's DNS-less view of the test domains);
  `/learnspam` with the controller password → `{"success":true}`; 0 problems; containers and network removed.
- Coverage: rspamd 100/96/100, clamav 100/97/100.

## Black-box Postfix

`node conformance/outbound/postfix.ts [--port 22525]` starts Postfix (Alpine 3.20 package, container
`s-outbound-postfix-…`, 127.0.0.1 only, removed afterwards) for `example.test` with the test certificate, then runs
`conformance/outbound/scenario.ts`: one 8-bit message to bob, carol and an unknown user under `tls.mode=verify`, a
second message, and the bounce back to the sender. Result 2026-11-29: verified STARTTLS (TLSv1.3,
TLS_AES_256_GCM_SHA384), pipelined envelope, Postfix's 550 5.1.1 for the unknown user, the DSN accepted by Postfix and
found in bob's mailbox, the second message on the reused connection, 0 problems. CI runs the same scenario against the
v4 sink (`test/scenario.test.ts`).

## Outbound benchmark (`node bench/outbound/run.ts [--messages 2000] [--size 4096] [--concurrency 10] [--queue fs|memory]`)

The same 2000 queued 4 KB messages (one recipient each, one destination), drained to one v4-engine sink in its own
process, concurrency 10 for both. v3.4.2's queue files are written in v3 format and v3 delivers them at boot (its time
includes start-up); v4 starts with a filled queue. 2026-11-29 09:30, load 11, M4 Pro shared with other agents:

| target | msg/s | CPU ms/msg | connections |
|---|---|---|---|
| v4, FS queue (`@haraka/queue` FS store, fsync on) | 206 | 1.41 | 10 |
| v4, memory queue | 5,227 | 0.23 | 10 |
| v3.4.2 (queue on disk, no fsync) | 754 | 0.68 | 2,000 |

The delivery path (pools with RSET reuse, PIPELINING, one connection per concurrent slot) is 7× v3's throughput at a
third of its CPU per message; the FS queue store is the bottleneck: 25× slower than the memory store, below v3. Likely
causes, not yet profiled: an fsync per `complete` (v3 unlinks without fsync) and per-lease scans of every entry. That
store is s-server's (`packages/storage/queue/src/fs-store.ts`); profiling it is the next step. Earlier runs at load 60-90 gave
the same ordering.

## Gaps

- The crash count for quarantine is in memory; a restart resets it.
- After a mid-DATA failure the next MX is tried on the next attempt, not the same one (one body stream per attempt).
- An expired lease from a crashed process is turned into a deferral by the store; outbound does not fire `deferred`
  for that lost attempt (the store contract does not say which process fires it).

## Housekeeping

- Temp-dir cleanups I ran deleted only my own prefixes (`$TMPDIR/s-outbound-*`, `kill-guard-*`, `clamav-test-*`,
  `/tmp/kgcov-*`, `/tmp/kg*.rep`), never shared ones.

## Re-run (mail authentication and filtering)

```sh
node --test plugins/mailauth/test/*.test.ts plugins/rspamd/test/*.test.ts plugins/clamav/test/*.test.ts
node conformance/mailauth/blackbox.ts        # needs docker; pulls rspamd/rspamd, redis:7, clamav/clamav-debian
```

## Re-run

```sh
npm ci
node --test packages/services/outbound/test/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/services/outbound/src/**' \
  --test-coverage-include='conformance/outbound/**' packages/services/outbound/test/*.test.ts
npm run ci
```

## Sources (clean-room)

RFC 5321, 1870, 2033, 2034, 2920, 3207, 3461, 3463, 3464, 3834, 4954, 6152, 6376, 6522, 6531, 6533, 7505, 8301, 8460,
8461, 8463, 8689; Haraka v3 docs and behaviour (MIT); mailauth (MIT) as a black-box verifier only. No AGPL/GPL/LGPL
source was opened.
