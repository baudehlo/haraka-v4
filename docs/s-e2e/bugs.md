# Bugs found by the e2e suite

| # | Owner | Bug | Test |
| --- | --- | --- | --- |
| E1 | s-admin (packages/bundle) | Quickstart's `config/plugins` has only `dkim_sign`: inbound MX runs no SPF/DKIM/DMARC and writes no Authentication-Results. examples/suite lists `spf dkim arc dmarc auth_results junk junk_classify` | `mail authentication checks are enabled` |
| E2 | s-admin (packages/bundle) | Quickstart's `config/services` lacks `@haraka/pop3` (and writes no pop3.ini), so the install offers no POP3 | `POP3 is offered` |

E1 and E2 fixed on main by the parent (2026-11-29): quickstart enables the mailauth plugins and the POP3 service; the e2e suite passes 7/7.
E3 fixed on main by the parent (2026-11-29): the authserv-id and SPF `me` default to the session's local host (config/me).
