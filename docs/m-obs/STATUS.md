# m-obs status

Branch `m-obs` on main a345df8d. All items of the brief are done; CHANGELOG lines are in `requests.md`.

`npm run ci` on HEAD: licences, lint, format, typecheck, coverage (6304 tests, 6303 pass, 1 pre-existing skip; every
package at or above 95 %, the 100 % list all green, `@haraka/otel` 99.7 / 97.3 / 96.9), build: ok.

## Metrics (part 1: a7204024, before this session)

Hook time, message size, spool, queue depth, Node gauges. `npm run typecheck` failed on that commit (an untyped
destructure in `fs-store.test.ts`); fixed in `7ef52a5d`.

## Metrics (part 2): one commit per area

Every metric is listed in docs/METRICS.md (name, type, labels, meaning) and has a test asserting the exported text
in `packages/kernel/haraka/test/metrics.test.ts`; each publisher has its own test for the channel message.

| Area | Commit | Channels | Metrics |
| --- | --- | --- | --- |
| TLS, refusals, backpressure | `d9164423` | `haraka:tls:handshake[:failed]`, `haraka:listener:refused`, `haraka:connection:pause` (wire) | `tls_handshakes_total{side,version,group}`, `tls_handshake_failures_total`, `tls_handshake_duration_seconds`, `listener_refused_total`, `connection_pauses_total` |
| AUTH and bans | `2760a685` | `haraka:auth` (auth), `haraka:ban` (ban) | `auth_attempts_total{protocol,mechanism,result}`, `bans_total`, `bans_lifted_total`, `ban_hits_total` |
| SPF/DKIM/DMARC/ARC, DKIM signing | `de024efd` | `haraka:check` (core kernel), `haraka:dkim:sign` | `mail_auth_results_total{check,result}` (skipped counts), `dkim_signatures_verified_total`, `dkim_signing_total`, `dkim_signatures_added_total` |
| Delivery | `ee8c9bc2` | `haraka:delivery:start/end` carry outcomes, provider, timings | `delivery_attempts_total`, `delivery_recipients_total{step,result,provider}`, `delivery_active`, `delivery_attempt_duration_seconds`, `delivery_latency_seconds{provider}` |
| DNS | `87d31370` | `haraka:dns:lookup` | `dns_lookups_total{type,result}`, `dns_lookup_duration_seconds` |
| IMAP, POP3, ManageSieve | `f5bbb981` | `haraka:session:*`, `haraka:command`, refusals | `sessions_*`, `session_duration_seconds`, `commands_total`, `command_duration_seconds` |
| JMAP, DAV | `26d27e78` | same (an authenticated request is a session; a method call or request is a command) | same |
| Store RPC | `67b2951f` | `haraka:store:rpc` | `store_rpc_total{method,result}`, `store_rpc_duration_seconds` |
| HTTP, certificates | `769db3e4` | `haraka:http:request`, `CertStore.list()` | `http_requests_total{mount,method,status}`, `http_request_duration_seconds`, `certificate_expiry_days{store,name}` |

Labels stay low-cardinality: no address, user or domain (a destination is its provider group, a certificate its
first name).

`core` gained `publishDiagnostic(name, message)` (`diagnostics-publish.ts`), the typed publisher over
`DiagnosticChannels`; the channel maps of wire, auth, ban, outbound, deliver and store-sqlite are each package's own.

## OpenTelemetry: `5a653b57`

`@haraka/otel` (`packages/observability/otel`), opt-in through `config/services`. See its README. Licence gate:
ten `@opentelemetry/*` packages, all Apache-2.0, recorded (decision N31).

## An adjacent bug fixed on the way: `7adc2826`

A TLS 1.3 server that read the client's FIN with its Finished saw the handshake fail, then re-attached the close
listener to a socket whose close event had fired: the session never closed, so `server.close()` (drain) hung for
ever after a client dropped right after STARTTLS (reproduced 6/6 with `node --test`, fixed with a failing test first).
iPhone Mail dropping a connection right after STARTTLS would have hit it on the live install.

## Notes for the owner

- `textTraceIds` (set by the otel service) now also reaches the SMTP session's own lines: the session logger binds
  `trace_id` (`session.ts`), so `disconnect …` prints it; the wire driver's `connect ip=` line is written before the
  session exists and has none.
- The delivery provider group (`packages/services/outbound/src/providers.ts`) names about twenty providers from the
  MX host and the consumer domain; a tenant of Google or Microsoft is recognised by its MX, anyone else is `other`.
- `sample_ratio` applies to roots only (a session, a delivery whose inbound trace was not recorded here); children
  follow their parent.
- Not done, by design: OTel logs and metrics export (the native Prometheus registry stays the source; 00 §3.2.9).
