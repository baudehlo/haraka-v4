# x-milter STATUS

Package `@haraka/external` (`packages/external`), runners in `conformance/external/`. Decisions: [DECISIONS.md](DECISIONS.md);
requests to other owners: [requests.md](requests.md).

## Done

- **Milter client** (Sendmail milter protocol v6, the MTA side as Postfix speaks it), plugin `milter`,
  `[milter.<name>]` in `external.ini` (`socket`, `stages`, `timeout_ms`, `on_error`):
  option negotiation (NO*/NR_* skips, SKIP, HDR_LEADSPC, v2–v6 milters), macros (Postfix defaults or the milter's
  smfi_setsymlist lists), connect/helo/mail/rcpt/data/header/eoh/body/eom, ABORT on reset, QUIT on disconnect;
  replies accept/continue/reject/tempfail/discard/replycode (multi-line, 421)/connfail/progress/skip; modifications
  add/insert/change/delete header, add rcpt (with parameters), delete rcpt, change from, quarantine, replace body
  ; timeouts; `on_error` per milter. Sockets: `inet:host:port`, `inet:port@host`, `inet6:`, `unix:`/`local:`.
- `config/plugins` names `milter` / `policy`: both are in the server's built-in plugins.
- **Postfix policy delegation client**, plugin `policy`, `[policy.<name>]` (`socket`, `stage`, `timeout_ms`,
  `on_error`): the attribute protocol at MAIL, RCPT or DATA, pooled connections, access(5) actions (see P3).
  Tested against `conformance/external/policy-server.ts` (a tiny greylisting server, also runnable).
- **MTA Hooks client** (draft-degennaro-mta-hooks-02), plugin `mtahooks`, `[mtahooks.<label>]`: discovery,
  registration (confirmed narrowing only, renewal, 404 re-registration, DELETE on shutdown), inbound stages
  connect/ehlo/mail/rcpt/data as one chain per stage, filters, property projection, JSON Patch with §6.2 validation
  (grants with values/max/relax, most-specific grant, stricter-only actions, immutable fields, recipients, header and
  address checks), actions → decisions, header edits in place, recipients, sender, ext/findings, delayMs, onFailure;
  HTTP(S) with bearer token or client certificate, NDJSON over a unix socket, and scanners Haraka runs itself
  (`command =`, Node `--permission`, restart policy). Tested against
  `conformance/external/reference-scanner.ts` (HTTP and NDJSON; runnable).
- End-to-end (`conformance/e2e/suite.test.ts`, "external plugins"): greylisting policy server (first RCPT 450, retry
  250), the reference scanner run by Haraka (`command =`) adding its header, and Rspamd's milter (GTUBE 554, clean mail
  gets X-Spamd-Bar; skipped with the reason when Docker or the image is missing). Passed 2026-11-30.
- Interop: against the real Rspamd proxy worker in milter mode (container): clean mail queued with its X-Spamd-Bar and
  Authentication-Results headers, GTUBE refused `554 5.7.1 Gtube pattern` (2026-11-30, passed).

## Gaps

- MTA Hooks: outbound stages (route, transmit, delivery, dsn), CBOR, network permission for spawned scanners,
  body changes through `bodyValues`/`bodyStructure` (`rawMessage` works), EHLO `capabilities`, several subscriptions per label (DECISIONS M1–M12).
  No third-party scanner was available to run against.

- OpenDKIM not run: no maintained container image.
- FILTER is not supported by the policy client (no transports per message).

## Numbers

- 89 package tests + 3 e2e scenarios; coverage of `packages/external/src`: lines 100%, branches 99.6%, functions 100%.

## Re-run

- `node --test packages/external/test/*.test.ts`
- `node --test --test-name-pattern='external plugins' conformance/e2e/suite.test.ts`
- `node conformance/external/policy-server.ts [port]` (greylisting policy server, default port 36025)
- `node conformance/external/reference-scanner.ts` (MTA Hooks reference scanner; prints its discovery URL and token)
- `node conformance/external/milter-blackbox.ts` (Docker; container `x-milter-rspamd-*`, removed after)
