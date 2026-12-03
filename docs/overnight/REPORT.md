# Haraka v4: state (updated 2026-11-30)

`main` at the latest commit passes `npm run ci`: 5,880 tests and the full coverage gate (≥95% per package, 100% on the
pure packages). Key decisions and how to change them: `docs/decisions/README.md` (N1–N17, plus one decision file per
area).

## Try it

```sh
cd /Users/matt/Dev/haraka-v4
npm run dev:suite
```

- Open <http://127.0.0.1:21080/webmail/> and sign in as `alice@suite.test` / `alice-dev-password`.
- SMTP: MX on 21025, submission on 21587. IMAP: 21143. POP3: 21110. ManageSieve: 21190.
- Admin UI: `/admin`.
- A fresh install: `npm run quickstart -- <domain>`. It writes a config dir, creates the first operator, prints the DNS
  records and runs the DNS doctor.
- Docker: `packages/kernel/bundle` (Dockerfile + compose). The image was built and smoke-tested: non-root, read-only root.
- The end-to-end acceptance suite against a quickstart install: `node --test conformance/e2e/suite.test.ts` (13/13). It covers SMTP submission, SPF/DKIM/DMARC Authentication-Results, POP3, DKIM-signed outbound verified at a sink, DSN, ManageSieve fileinto + vacation, IMAP QRESYNC, JMAP submission + push, auto-ban and the queue API.

Verified by hand this morning:
- **In:** SMTP → delivery → IMAP and the webmail, with Authentication-Results present.
- **Out:** a reply sent from the webmail → JMAP submission → outbound → a DSN back to the inbox.
- **DMARC:** example.org's real `p=reject` policy was enforced.

## What is built

| Area | Packages | Highlights |
|---|---|---|
| SMTP | smtp, wire, haraka | Sans-IO engine (server and client), PIPELINING, CHUNKING, SMTPUTF8, DSN, PROXY v1/v2, XCLIENT, the v3 reply table, smuggling invariants, v3 differential |
| Plugins | core, config, legacy, testing | Typed hook kernel with 6 kinds, findings → policy, scopes, hot-reload config; v3 plugins run unchanged (40/40 org suites); every plugin crash → 4xx |
| Queue, outbound | queue, outbound | FS queue that reads v3 queues, holdUntil, pools + PIPELINING, MTA-STS, DANE, REQUIRETLS, TLS-RPT, DKIM signing (RSA + Ed25519), DSNs |
| Mail auth, filtering | mailauth, rspamd, clamav, sieve, managesieve | SPF, DKIM, ARC verify, DMARC RFC 9989; Rspamd + ClamAV; Sieve with 30+ extensions, vacation, SRS redirect |
| Store | store, store-sqlite, store-postgres, blob-fs, blob-pack, blob-s3, notify, search-fts5, search-postgres | Pluggable drivers with a conformance kit, kill -9 durability, FTS5/Postgres search |
| Access | imap, pop3, jmap | IMAP4rev2 Must + Should + Later tiers (imaptest 0/460 base); JMAP core, mail, WebSocket, push, Contacts, Sieve, MDN (JMAP-TestSuite 159/173) |
| Accounts | auth, ban | SASL (PLAIN, SCRAM-PLUS, OAUTHBEARER, EXTERNAL), directory on SQLite/Postgres/LDAP, passkeys, TOTP, app passwords, auto-ban |
| Calendars, contacts | groupware, dav | One store for CalDAV (RFC 4791), CardDAV (RFC 6352), scheduling + iMIP (RFC 6638/6047) and JMAP Calendars (draft-35) + Contacts; own iCalendar/vCard codec and RRULE engine; CalDAVTester 0 unexpected, Radicale black-box diff |
| External plugins | external | Milter (protocol v6), Postfix policy delegation, MTA Hooks (HTTP, NDJSON socket, spawned under `--permission`) |
| v3 parity | legacy, plugin-bundled | v3 bundled plugins ship unmodified; native smtp_forward, smtp_proxy, lmtp, auth_* ports; v3 CLI flags; `docs/x-parity/parity.md`, `packages/kernel/haraka/v3-to-v4.md` |
| Sharing | store, auth, imap, jmap, dav, webmail, admin-ui | One rights model (RFC 4314 letters) checked in one store layer for every protocol: IMAP ACL + NAMESPACE, JMAP Sharing (RFC 9670), DAV sharing + calendar proxy, delegation, send-as / on-behalf (SMTP + JMAP), shared accounts (support@), groups (SQL, LDAP), per-user \Seen; enforcement matrix (101 rows, 825 cases) end to end per protocol (`docs/s0-share/`) |
| AI assistants | mcp | MCP server at `/mcp` + `haraka mcp` stdio; OAuth 2.1 server; scoped tools, sending opt-in (N17, `docs/x-mcp/THREATS.md`) |
| UI and ops | webmail, admin-ui, onboard, autoconfig, bundle | Fastmail-style JMAP webmail (threads, search, filters, rich text, send later, notifications, calendar, contacts, invitations, connected apps); admin UI; DNS records + doctor; ACME; quickstart; Docker |

## Numbers

- **Inbound:** CPU per message with 50 v3 no-op plugins is 1.47× better than v3. Heap retained per idle SMTP session
  after EHLO is 7.8 KB (budget 8 KB). Raw RSS without forced GC is still higher than v3 (25.9 vs 17.6 KB/conn):
  uncollected setup garbage, not retained memory.
- **Outbound:** v4's delivery path runs at 5,227 msg/s with the memory queue (v3: 754). The FS queue does 600–870 msg/s,
  at par with v3.
- **IMAP on a 100k-message mailbox:** SELECT 13 ms, BODY search 16 ms, header search 10–43 ms. Every 08 budget is met.
- **New-blob writes with blob-pack:** 1.4k–2.5k msg/s in-process. Through a store process: 1,617–1,863 msg/s for one
  account (target 1k met), but only 700–754 msg/s for 8 accounts. One SQLite file per store process is the next lever
  (docs/s-packperf).

## Open (each agent's docs/<name>/STATUS.md has the detail)

- **Performance:** blob-pack with many accounts per store process; a 30-minute IMAP soak was started this
  morning (results in docs/s-imap/STATUS.md).
- **Planned next (not started):**
  - **Bulk outbound (KumoMTA-class sending):** `/Users/matt/Dev/research/haraka-v4-2026/10-bulk-outbound-plan.md` (WPs
    O0–O8, milestones BO1–BO4: MX-site grouping, egress IP pools/warmup, provider shaping + `tsa` backoff, campaign/tenant
    fairness, million-message `@haraka/queue-postgres`/`queue-sqlite`, `plugins/bulk-inject`, `plugins/bulk-events`).
  - Optional Lever 4 (direct-to-store local delivery fast path — pinned until reviewed after Levers 1–3).
- **Not built:**
  - BURL: rejected (N16, security); IMAP URLAUTH is off by default.
- **Real clients (2026-12-01, `docs/c-clients/`):** macOS Mail/Calendar/Contacts and iOS Mail/Calendar/Contacts pass
  the checklist. iOS Mail needs IMAPS on 993 (`examples/clients/standard-ports.sh`). Fixed on the way: TLS hello lost
  while the certificate loaded, bytes pipelined behind COMPRESS, free/busy ignoring `X-CALENDARSERVER-MASK-UID`,
  webmail RSVP needing Edit. Android, Thunderbird and K-9 are left to the community.
- **Done since the first draft of this report:**
  - server-side Undo Send (JMAP FUTURERELEASE on queue holdUntil);
  - webmail rich-text compose and address-book autocomplete;
  - quickstart now enables the mail-authentication checks and POP3;
  - Authentication-Results uses config/me;
  - blob-pack retries SQLITE_BUSY at open after a crash;
  - webmail: send later with a Scheduled view, an installable app with new-mail notifications (Web Push), inline
    attachment previews;
  - graceful drain sends 421/BYE to open sessions and closes services in reverse start order (e2e 14/14).
- **Q3 (repo layout, N20):** decided (core monorepo, plugins split at API freeze as `@haraka/plugin-*`); target is the existing `haraka/Haraka` repo (keeping stars — still to negotiate with Matt Simerson). Code stays in this local repo with no remote for now.
- **Process lesson:** 10 agents and their sub-agents overloaded the Mac and then hit the provider rate limit at 22:45.
  Run about 5 at a time (N12).

## Security review (2026-12-01)

Four reviewers (auth, access, input, web) plus follow-ups; every finding fixed for its class at one choke point, with
tests that failed first. Findings, sound areas and residual risks: `docs/sec-auth/`, `docs/sec-auth2/`,
`docs/sec-access/`, `docs/sec-input/`, `docs/sec-web/`, `docs/x-crlf/AUDIT.md`, `docs/x-backscatter/`. Shared guards:
`@haraka/core` `assertLineSafe`/`assertHeaderField`/`public-net` (SSRF), the ReDoS gate (`tools/redos/`), the store's
SharingService views, `Credentials.changed`, the client-address function, connection caps and body/memory budgets.
