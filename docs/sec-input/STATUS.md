# sec-input status

Security review of untrusted input, parsers and resource exhaustion (task: sec-input). Findings with severities,
sites, tests and residual risk: [FINDINGS.md](FINDINGS.md). Decisions: [DECISIONS.md](DECISIONS.md).

## Done (all fixed for the class, with tests)

| ID | Severity | What |
| -- | -------- | ---- |
| SI-1 | High | ReDoS: 43 super-linear regex sites rewritten; gate `test/tools/redos.test.ts` (recheck over every literal and `new RegExp` template) |
| SI-2 | High | HTTP bodies: `HttpMount.maxBodyBytes`, enforced by the shared listener (413) |
| SI-3 | Low | JMAP object limits checked once in dispatch for every method |
| SI-4 | High | Connection caps per listener and per address (IPv6 /64) on every TCP listener and the HTTP listener |
| SI-5 | High | SMTP message bodies: process-wide memory budget, 452 4.3.1 past it |
| SI-6 | High | Literals before authentication: 8 KiB budget (ManageSieve held ~230 MB per command, IMAP 16 MB) |
| SI-7 | Medium | SMTP header separator scan linear |
| SI-8 | Medium | Outbound `mx_address_limit` (RFC 5321 §5.1) |
| SI-9 | Low | Milter modifications capped, linear packet reader |
| SI-10 | High | iCalendar/vCard parameters (98 s → 74 ms per 1 MB line) and DAV XML attributes linear |
| SI-11 | High | Runtime regexes: Autodiscover (cubic, unauthenticated), IMAP LIST (exponential, now RE2), MTA Hooks globs |
| SI-12 | Medium | An aborted DNS lookup cancelled every query of the shared resolver |
| SI-13 | Low | Pre-auth deadline armed once: POP3 restarted it per command, ManageSieve had none |
| SI-14 | Medium | `max_recipients` (1000 per SMTP transaction) |

Checked and sound (reasons in FINDINGS.md): SMTP engine (DATA scanner, smuggling, BDAT, line limits, post-DATA
flood), PROXY v1/v2, XCLIENT trust, COMPRESS=DEFLATE bombs, DAV XML (no DOCTYPE/entities, depth 64), RRULE budgets,
Sieve limits (steps, includes, redirects, RE2 for `:regex`/`:matches`, vacation loop checks), blob-fs ids, static
assets, outbound reply limits and deadlines, MTA-STS/policy/MTA Hooks reply caps, MIME parser limits (depth,
parts, header bytes; linear on hostile headers, addresses, comments, boundaries, encodings), JMAP filters nested
100,000 deep (a `serverFail` for that call, the server stays up), IMAP pre-auth deadline (absolute 60 s).

## Residual (not fixed; recorded in FINDINGS.md)

- RRULE: up to ~1.5 s CPU per hostile iCalendar object (per-expansion budget, not per message).
- Message-index: ~0.5 s per MiB of header fields (linear; every part's header is parsed).
- Slowloris within the caps: a client may hold a slot until the idle timeout (SMTP 5 min).
- rspamd, ClamAV, OIDC discovery replies read whole (operator backends, bounded by timeouts).
- Regexes built piece by piece in code are outside the ReDoS gate.

## Re-run

```sh
node tools/redos/check.ts                       # the ReDoS gate alone (about 5 s)
node --test test/tools/redos.test.ts packages/kernel/haraka/test/http-limits.test.ts packages/kernel/haraka/test/connection-caps.test.ts
```
