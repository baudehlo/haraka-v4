# @haraka/outbound

Outbound mail delivery: MX routing, connection pools, retries, DSNs, TLS policy (MTA-STS, DANE, REQUIRETLS, TLS-RPT)
and DKIM signing. The built-in `outbound` service (`config/services` line `outbound`) runs in the server process and
delivers the queue's `remote`, `dsn` and `report` items over the SMTP client engine.

## What it does

- MX: preference order with random ties, implicit MX, Null MX (556 5.1.10), NXDOMAIN bounces, every other DNS error
  defers; address literals; IPv4/IPv6 order (`address_preference`); local-address MX filtered unless `local_mx_ok`.
- SMTP client over `@haraka/smtp` and `@haraka/wire`: EHLO with HELO fallback, LHLO, pipelined MAIL/RCPT/DATA,
  STARTTLS and re-EHLO, AUTH PLAIN/LOGIN, SIZE/8BITMIME/SMTPUTF8/DSN/REQUIRETLS only where offered, RFC 5321
  §4.5.3.2 timeouts.
- Transport: tries every MX and address; connection failures move on, transaction replies are final; per-recipient
  outcomes.
- Pools: RSET on checkout, `max_messages` per connection, idle QUIT; reuse only when the TLS policy is still met.
- Scheduler: per-destination leases, `max_connections`, `max_per_destination`, per-class limits (`dsn`, `report`);
  a throttle reply halves a destination's limit; wakes on `onReady` plus a poll; crash → defer → quarantine after N.
- Retries: replies classified (greylist, throttle, dns, connection, timeout, tls, protocol, transient, permanent);
  schedule with `*n` repeats, jitter and class minimums; past `max_age` it bounces 5.4.7 with the last error.
- DSNs: RFC 3464 multipart/report, RET FULL/HDRS, ENVID, ORCPT, NOTIFY; one delay DSN per recipient after
  `delay_notice`; `relayed` DSNs; null-sender mail never bounced; DSNs queued as class `dsn` (class `local` for a
  sender with a mailbox here) and DKIM-signed from the key store (`dkimKeyStoreRef`, e.g. the `@haraka/onboard/dkim`
  service, else the files in dkim_sign.ini `keys_dir`, as `dkim_sign` reads them; no key: unsigned), with the keys of `main.me`, else of its
  nearest parent domain with keys (relaxed DMARC alignment); TLS reports too. Before signing, the `beforeQueue` option
  runs on each (haraka runs v3 plugins' `pre_send_trans_email` there, so haraka-plugin-dkim signs them as in v3, N47). The same builder reports the delivery
  step's bounces and `delivered` notices (`dsnReporterRef`). Each failed or delayed recipient carries the reply that
  ended it, in the text and in `Diagnostic-Code`, local reasons included; `Remote-MTA` only for a peer's reply.
- TLS policy, strictest wins: opportunistic (with cleartext fallback), verify, MTA-STS (discovery, HTTPS fetch,
  cache in KV or memory, enforce filters MX, testing only reports), DANE (TLSA DANE-EE/DANE-TA against a validating
  resolver), REQUIRETLS (5.7.30), `TLS-Required: No` waiver.
- TLS-RPT: collects RFC 8460 results and, when enabled, sends daily reports by HTTPS POST or mail (gzip).
- Smarthost (`[relay]`): host, port, AUTH, LMTP, implicit TLS.
- Hooks: `send_email`, `route`, `get_mx`, `tls_policy`, `deferred`, `bounce`, `delivered`, `delayed`, with one
  terminal event per recipient per attempt. `deferred` may `discard`, or `tempfail` with `retryAfter` to set the next
  attempt; `bounce` runs before the DSN is queued and `discard` sends none. An MX with `lmtp` is delivered by the
  `lmtp` transport.
- DKIM signing: the native `dkim_sign` plugin on `queue_outbound` signs for the From domain (else the envelope
  sender's) with every key of that domain: RSA-SHA256 and Ed25519-SHA256, simple/relaxed, oversigning, `x=`; keys from
  `dkimKeyStoreRef` or `config/dkim/<domain>/<selector>.pem`.
- Log lines of a delivery carry `queue_id`, `trace_id`, the original `txn_id` and `tenant`; `haraka:delivery:start`/`end`
  diagnostics channels mark each attempt, the end one with the recipients by outcome, the destination's provider group
  (`providerOf`), the attempt's time and the item's age (docs/METRICS.md).

## Public API

- Service: `outboundService(options?)` → `ServiceFactory` (options `transports`, `dialer`, `stsFetch`, `ca`,
  `hostname`, `configDir` for dkim_sign.ini `keys_dir`, `beforeQueue` for generated mail). Needs `queueStoreRef` and `dnsServiceRef`; uses `kvServiceRef`, `clockServiceRef`,
  `metricsServiceRef`, `directoryServiceRef` and `dkimKeyStoreRef` when present. Provides `tlsReportsServiceRef` and
  `dsnReporterRef` (DSNs for the delivery step's final outcomes). `main.me` defaults to the server's name (config/me).
- `dkimSignPlugin(options?)`, `dkimKeyStoreRef`, `dkimSignConfigShape`, `fileKeyStore`, `memoryKeyStore`,
  `signMessage`, `signHeaders`, `BodyHasher`.
- `queueDsn`, `notifies`, `dsnReporter`, `dsnReporterRef`, `DsnReporter`.
- Building blocks: `OutboundRunner`, `SmtpTransport`, `ConnectionPool`, `StsResolver`, `httpsStsFetch`,
  `TlsReportCollector`, `sendTlsReports`, `stubResolver`, `matchTlsa`, the MX resolver, the DSN builder, the reply
  classifier, `outboundHookTable`, `deliveryContext`.
- `outboundConfigShape`, `toSettings`, `hostPort`.

## Configuration

`outbound.ini` (every key has a default; `enabled`, scheduling, retry, DSN and TLS settings follow reloads, pool and
timeouts apply at start). `enabled=false` on a reload stops new deliveries; attempts in flight finish:

| Section | Keys (defaults) |
| --- | --- |
| `[main]` | `enabled` (true), `me` (host name), `max_connections` (100), `max_per_destination` (10), `address_preference` (`prefer-ipv4`; `prefer-ipv6`, `ipv4`, `ipv6`), `local_mx_ok` (false), `mx_address_limit` (10: MX hosts looked up and addresses tried per attempt; 0 no limit), `lease` (10m), `poll` (5s) |
| `[classes]` | `dsn` (2), `report` (2) |
| `[pool]` | `max_messages` (100), `idle` (30s) |
| `[timeouts]` | `connect` (30s), `greeting` (5m), `command` (5m), `data_end` (10m) |
| `[retry]` | `schedule` (`1m,5m,10m,20m,40m,1h*2,2h*2,4h*4,8h*12`), `max_age` (5d), `delay_notice` (4h), `quarantine_after_crashes` (5) |
| `[dsn]` | `ret` (`HDRS`), `max_full` (10MB), `unverified` (`drop`; `send`): automatic mail to an unverified envelope sender, see below |
| `[tls]` | `mode` (`opportunistic`; `none`, `required`: STARTTLS with any certificate, else the next MX; `verify`), `verify_domains`, `no_tls_domains` (recipient domains), `verify_hosts`, `no_tls_hosts` (MX names, addresses, CIDRs), `key`, `cert` (client certificate PEM files in config/, read at start, sent when an MX asks), `mta_sts` (true), `dane` (false), `dane_resolver`, `min_version` (`TLSv1.2`), `ca` |
| `[tls_rpt]` | `enabled` (false), `org`, `contact`, `from` |
| `[relay]` | `host`, `port` (25), `user`, `pass` (sent only over TLS unless `[tls] mode=none`), `lmtp` (false), `implicit_tls` (false) |

v3's keys (top level or `[main]`) are read for the v4 key they map to when that is unset: `disabled`, `tls` (`verified` is `verify`), `enable_tls`,
`concurrency_max`, `inet_prefer`, `connect_timeout`, `pool_timeout`, `temp_fail_intervals`, `maxTempFailures`
(`outboundConfigSchema`; the table is in packages/kernel/haraka/v3-to-v4.md). v3 tls.ini `[outbound] force_tls_hosts`
(else `[main]`'s) and `no_tls_hosts` fill both the domain and the host lists when those are unset, and its `key`, `cert`
the client certificate (N42).

Per MX address, strictest wins (`hostPolicy`, N41): a `verify_hosts` match raises the policy to at least `verify`; a
`no_tls_hosts` match, else a `get_mx` answer's `tls` (v3 `mx.tls`), replaces `[tls] mode` for that MX, but never a
policy a domain list, MTA-STS, REQUIRETLS, DANE or a `tls_policy` plugin set.

**Backscatter rule** ([docs/x-backscatter/DECISIONS.md](../../../docs/x-backscatter/DECISIONS.md)). `queueDsn` makes
every DSN, from this runner and from the delivery step's `DsnReporter`. When the queue item's envelope sender is not
verified (received unauthenticated, no SPF pass, no aligned DKIM pass: the `sender_auth` note, `senderVerified` in
`@haraka/deliver`), it sends no `delivered`/`relayed` report, sends `failed`/`delayed` reports only with
`[dsn] unverified = send` and then headers only, and otherwise logs `… DSN for … not sent: sender not verified …`
with the item's `queue_id`. `DsnReporter.unverified` gives the setting to the vacation and SRS paths.

`dkim_sign.ini [main]`: `canonicalization` (`relaxed/relaxed`), `headers`, `oversign`, `expire` (0 = no `x=`),
`keys_dir` (`dkim`, relative to the config directory). Add `dkim_sign` to `config/plugins` to sign.

## Standards

RFC 5321, 1870, 2033, 2034, 2920, 3207, 3461 and 3464 (DSN), 3463, 3834, 4954, 6152, 6376 (DKIM), 6522, 6531, 6533,
7505 (Null MX), 7672 (DANE for SMTP), 8301, 8314, 8460 (TLS-RPT), 8461 (MTA-STS), 8463 (Ed25519 DKIM), 8689
(REQUIRETLS).

## Depends on / used by

- Depends on: `@haraka/core`, `@haraka/config/schema`, `@haraka/queue` (sender verdict),
  `@haraka/smtp`, `@haraka/wire`, `@haraka/sasl`, `haraka` (service types).
- Used by: `haraka` (built-in `outbound` service and `dkim_sign` plugin), `onboard` (DKIM keys), `plugin-bundled`.

## Tests

```sh
node --test 'packages/services/outbound/test/**/*.test.ts'
node conformance/outbound/postfix.ts      # black-box delivery to Postfix in a container (Docker)
node bench/outbound/run.ts --messages 2000
```

The tests deliver to a v4-engine SMTP sink over TCP (`conformance/outbound`), with a fake DNS zone and a test CA.

## Limits and gaps

- The crash count for quarantine is in memory; a restart resets it.
- After a mid-DATA failure the next MX is tried on the next attempt.
- An expired lease from a crashed process becomes a deferral in the store; outbound fires no `deferred` hook for it.
- DANE needs a DNSSEC-validating resolver on a trusted path (`dane_resolver`).

Details: [docs/s-outbound/STATUS.md](../../../docs/s-outbound/STATUS.md), [docs/s-outbound/DECISIONS.md](../../../docs/s-outbound/DECISIONS.md).
