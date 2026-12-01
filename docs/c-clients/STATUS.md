# c-clients STATUS

Branch `c-clients`. Owns `examples/clients/**`, `docs/guide/real-clients.md`, the root `dev:clients` script,
`docs/c-clients/**`. Decisions: [DECISIONS.md](DECISIONS.md).

## Done

- `examples/clients/config`: the suite for real clients over Tailscale (TLS from `tailscale cert`, Mailpit relay,
  plaintext auth only in TLS, Apple profile and Thunderbird autoconfig pointing at the ts.net name and 58xxx ports).
- `npm run dev:clients` (`examples/clients/dev.ts`): Tailscale and cert, Mailpit, server, first-start seed (support@
  shared account, events, contacts, mail), URLs. `--local` for loopback + self-signed.
- `examples/clients/check.ts`: 11 e2e checks against the running server (HTTPS cert, submission 587 STARTTLS and no
  plaintext AUTH before it, IMAPS LIST with support@ + IDLE push, outbound to Mailpit, JMAP, CalDAV invitation
  alice→bob + CardDAV, Apple profile `plutil -lint` + payloads, Thunderbird XML, ManageSieve, POP3S, log ids).
  11/11 pass on Tailscale (2026-11-30).
- Fixes elsewhere, each tested: listener host lists (`packages/haraka/test/clients-knobs.test.ts`), `http.ini
  access_log`, `log.ini timestamps`, auth lines with the session id for SMTP/POP3/ManageSieve
  (`packages/auth/test/log-ids.test.ts`), IMAP IDLE logged (`packages/imap/test/session-multi.test.ts`).
- Guide: `docs/guide/real-clients.md` (setup per client, checklist, where to look in logs).

## Client findings

- iOS 27.2.1 Mail (iPhone, 2026-12-01): after `3 OK DEFLATE active` it closes the connection within 7 ms to 1.5 s,
  sending nothing compressed (protocol trace, session 1E380AA7). COMPRESS is off in `examples/clients` until the cause
  is known. Afterwards iOS silently fell back to plain text on 58993 although Settings still showed SSL on: the packet
  capture showed a completed TCP handshake and no ClientHello. Reinstalling the profile clears it (guide).
- Server bugs found on the way, fixed with tests: a ClientHello arriving while the certificate loads was dropped
  (implicit TLS and STARTTLS); compressed bytes sent in the same read as `COMPRESS` were parsed as plain text.

## Gaps

- Standard ports (993/465/443) are not used (DECISIONS C1).
- No real device was driven here; the checklist is for Matt.
- tls.ini is read at start: a renewed Tailscale cert needs a restart of `dev:clients`.
- HTTP Basic logins (DAV) log `auth ok` without a connection id (no session id reaches the authenticator from HTTP).
- ManageSieve logs "auth ok" twice (its own line and the authenticator's).

## Re-run

```sh
npm run dev:clients
node examples/clients/check.ts        # --local against a --local server
node --test packages/haraka/test/clients-knobs.test.ts packages/auth/test/log-ids.test.ts packages/imap/test/session-multi.test.ts
```
