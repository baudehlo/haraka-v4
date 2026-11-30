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
  (see gaps); timeouts; `on_error` per milter. Sockets: `inet:host:port`, `inet:port@host`, `inet6:`, `unix:`/`local:`.
- **Postfix policy delegation client**, plugin `policy`, `[policy.<name>]` (`socket`, `stage`, `timeout_ms`,
  `on_error`): the attribute protocol at MAIL, RCPT or DATA, pooled connections, access(5) actions (see P3).
  Tested against `conformance/external/policy-server.ts` (a tiny greylisting server, also runnable).
- Interop: against the real Rspamd proxy worker in milter mode (container): clean mail queued with its X-Spamd-Bar and
  Authentication-Results headers, GTUBE refused `554 5.7.1 Gtube pattern` (2026-11-30, passed).

## Gaps

- SMFIR_REPLBODY and mid-block SMFIR_INSHEADER need `MessageBody.replaceBody` / `HeaderEditor.insert` from s-server
  (requests.md). Until then a body replacement is a milter failure and a mid-block insert appends.
- A changed header (SMFIR_CHGHEADER) moves to the end of the block.
- OpenDKIM not run: no maintained container image.
- FILTER is not supported by the policy client (no transports per message).
- The `milter` and `policy` plugins load by name only once s-server adds it to `builtinPlugins` (requests.md); library mode passes it.

## Numbers

- 54 tests; coverage of `packages/external/src`: lines 100%, branches 99.6%, functions 100%.

## Re-run

- `node --test packages/external/test/*.test.ts`
- `node conformance/external/policy-server.ts [port]` (greylisting policy server, default port 36025)
- `node conformance/external/milter-blackbox.ts` (Docker; container `x-milter-rspamd-*`, removed after)
