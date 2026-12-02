# Bugs found by the e2e suite

| # | Owner | Bug | Test |
| --- | --- | --- | --- |
| E1 (fixed) | s-admin (packages/kernel/bundle) | Quickstart's `config/plugins` has only `dkim_sign`: inbound MX runs no SPF/DKIM/DMARC and writes no Authentication-Results. examples/suite lists `spf dkim arc dmarc auth_results junk junk_classify` | `mail authentication checks are enabled` |
| E2 (fixed) | s-admin (packages/kernel/bundle) | Quickstart's `config/services` lacks `@haraka/pop3` (and writes no pop3.ini), so the install offers no POP3 | `POP3 is offered` |

E1 and E2 fixed on main by the parent (2026-11-29): quickstart enables the mailauth plugins and the POP3 service; the e2e suite passes 7/7.
E3 fixed on main by the parent (2026-11-29): the authserv-id and SPF `me` default to the session's local host (config/me).
| E3 (fixed) | s-mailauth (plugins/mailauth) | Authentication-Results authserv-id and the SPF `me` default to `os.hostname()` (`auth-results.ts:31`, `checks.ts:39`) instead of `config/me`, so a quickstart install stamps `Matts-MacBook-Pro.local` on inbound mail. RFC 8601 §2.5: the authserv-id names the ADMD's server; downstream filters trusting `mail.<domain>` ignore the header | `inbound MX: SPF, DKIM and DMARC pass …` |
| E4 | s-server (drain order in packages/kernel/haraka), with s-auth (`@haraka/auth` service drain) | SIGTERM on `haraka -c`: a submission session in DATA gets `451 4.3.0 Queuing failed` at end of data. The log shows `queue failed: database is not open` from packages/services/auth/src/directory/sqlite.ts: the directory closed while sessions were still draining. No mail is lost (the client retries the 4xx), but the drain is not graceful. Services should drain in reverse start order, and the directory should close only after the listeners' sessions have finished | `graceful drain: SIGTERM …` |
E4 fixed on main by s-server (37fa2e6): drain finishes listeners' sessions first, then services in reverse start order; the e2e suite passes 14/14.
