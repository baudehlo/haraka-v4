# Overnight build plan (2026-11-28 → 29)

Goal (Matt S.): wake up to a full-featured mail suite with webmail. Orchestrated by the parent agent, which merges
branches into `main` after `npm run ci`. Key decisions: `docs/decisions/README.md`.

## Contracts every agent builds to

- **Services (N3).** `packages/kernel/haraka/src/service.ts`: each package exports a `ServiceFactory` returning a
  `HarakaService` (TCP mounts on the wire driver, HTTP mounts on the shared HTTP listener, provided services, start,
  drain, health). Only `s-server` edits `packages/kernel/haraka` beyond that file; other agents export factories and the
  server composes them.
- **Shared services** travel by `ServiceRef` (`storeServiceRef`, `saslServiceRef`, `directoryServiceRef`,
  `queueStoreRef`). Until `s-auth` merges, other agents use an in-memory directory/SASL in tests.
- **HTTP.** One HTTP(S) listener (`[listener:http]`, default 8080 plain for dev and 443 TLS in production) serves JMAP,
  the webmail, the admin API and autoconfig by prefix. Request/Response are the WHATWG types (`node:http` adapter).
- **Config.** Each service has its own ini file with a schema (`imap.ini`, `jmap.ini`, `webmail.ini`, `auth.ini`,
  `outbound.ini`, `store.ini`).

## Waves

| Wave | Agent | Builds | Depends on |
|---|---|---|---|
| 1 | s-server | `createServer`, CLI `haraka`, process model, SMTP inbound session (engine + wire + kernel + legacy view), reply mapper, queue FS store (v3 format readable), deliver step to the store, HTTP listener + admin API core (health, metrics), bench v4/v3, crash injection | main |
| 1 | s-outbound | outbound delivery: MX, pools, retries, bounces/DSN, TLS policy incl. MTA-STS, DKIM signing | queue interface |
| 1 | s-imap | IMAP session + service, Must + Should tiers, IDLE/CONDSTORE/QRESYNC, COMPRESS, imaptest, Dovecot replay; POP3 | store, imap codec |
| 1 | s-auth | SASL service, directory (accounts, domains, aliases, groups, quotas, app passwords), password hashing, admin API routes, auto-ban | core |
| 1 | s-jmap | JMAP core + mail + submission + push + blobs + quotas + VacationResponse | store, auth interface |
| 1 | s-webmail | JMAP webmail SPA, Fastmail patterns, Playwright tests | JMAP API (spec first, then s-jmap) |
| 1 | s-blobpack | blob pack format (B5) | store |
| 2 | s-sieve | Sieve interpreter + ManageSieve + JMAP Sieve, delivery integration, vacation | deliver, store |
| 2 | s-mailauth | native checks: SPF, DKIM verify, DMARC (RFC 9989), ARC verify; Rspamd and ClamAV as external checks; spam training from Junk moves | server, store events |
| 2 | s-search | `SearchIndex` drivers (SQLite FTS5 baseline, Postgres trigram/BM25), candidate→verify, benchmark | store |
| 2 | s-admin | admin + self-service UI, DNS records + doctor, DKIM keys, autoconfig/autodiscover, `haraka quickstart` | auth, server |
| 3 | s-e2e | end-to-end suite test (submission → delivery → IMAP/JMAP/webmail), Compose bundle, user guide | all |

## Planned tracks (next)

- **Bulk outbound (KumoMTA-class sending):** `/Users/matt/Dev/research/haraka-v4-2026/10-bulk-outbound-plan.md` (WPs
  O0–O8, milestones BO1–BO4): MX-site grouping, egress IP pools + warmup/quarantine, per-`(source, site)` token-bucket
  rate limits + `re2js` provider shaping rules & automated `tsa` backoff, fair `(tenant, campaign)` scheduling,
  million-message `@haraka/queue-postgres` (`SKIP LOCKED`) & `@haraka/queue-sqlite`, `plugins/bulk-inject` (HTTP
  injection + safe `{{var}}` templating), `plugins/bulk-events` (disk-WAL webhooks, ARF FBLs, suppression lists), and
  admin UI/ISP-oracle/EC2 verification.
