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
- Fixes elsewhere, each tested: listener host lists (`packages/kernel/haraka/test/clients-knobs.test.ts`), `http.ini
  access_log`, `log.ini timestamps`, auth lines with the session id for SMTP/POP3/ManageSieve
  (`packages/services/auth/test/log-ids.test.ts`), IMAP IDLE logged (`packages/protocols/imap/test/session-multi.test.ts`).
- Guide: `docs/guide/real-clients.md` (setup per client, checklist, where to look in logs).

## Verified clients (2026-12-01, Matt)

- Verified by hand: macOS and iOS Mail, Calendar and Contacts (iOS 27.2.1, IMAPS through the 993 redirect), and the
  webmail.
- Not tested: Android (DAVx⁵, Thunderbird for Android / K-9) and desktop Thunderbird; left to the community. Their
  checklist sections in docs/guide/real-clients.md are unverified.

## Client findings

### iOS 27.2.1 Mail needs IMAPS on 993 (2026-12-01)

- Symptom: Mail spins. The first session after a profile install logs in, sends ID (and COMPRESS when offered) and
  closes; every later connection to 58993 is `TLS handshake timeout … read 0 bytes`.
- Investigation, in order:
  - A lost ClientHello (socket flowing before the TLS layer attached) and compressed bytes parsed as plain text were
    real server bugs, fixed with tests, but not this one.
  - COMPRESS was a red herring: with it off, the session closed right after ID. The close is iOS's verification probe
    ending after its second command.
  - Capabilities: a byte-for-byte replay of iOS's sequence against Dovecot 2.3.21 (black box, same certificate)
    showed identical TLS. A Dovecot-shaped capability list changed nothing.
  - A packet capture on utun7 (parent): the phone completes the TCP handshake to 58993 and sends nothing. TFO is not
    involved. Dovecot on 58996 behaves the same, so the server is not the cause.
  - With a pf redirect 993 → 58993 and a profile on 993, Mail syncs: sessions 3D540BBC (AUTHENTICATE, ID,
    SELECT/SEARCH/FETCH across mailboxes) and 5BDC3E9C (LOGIN, ID, LIST, NAMESPACE, CREATE, SUBSCRIBE, SELECT, SEARCH).
- Result: iOS Mail's sync connections send no ClientHello to an implicit-TLS port other than 993. `standard-ports.sh`
  and the guide cover it. The handshake-timeout line names a silent client, and every session's close line says who
  closed. The full capability list and COMPRESS are back on.

### iOS Calendar shows the meeting itself as a scheduling conflict (2026-12-01)

iOS asks for attendees' free/busy with a VFREEBUSY POST to the outbox and names the event being edited in
`X-CALENDARSERVER-MASK-UID` (Apple CalendarServer extension). The server ignored it, so bob's copy of the meeting made
him look busy at its own time. Now the outbox leaves that UID out of everyone's busy time
(`packages/protocols/dav/test/scheduling.test.ts`, the iOS request shape); outbox request bodies are traced at protocol level.

### Webmail: answering an invitation needed the Edit dialog (2026-12-01)

The event popover and the event's right-click menu now offer Yes / Maybe / No when the user is an invited
attendee (`isOrigin` false), through the existing RSVP code (`packages/services/webmail/e2e/suite/scheduling.suite.ts`).

## Gaps

- With the pf redirect on, this Mac's own connections to a redirect target (58993) time out while 993 works (`standard-ports.sh test`); the mechanism is unknown (no sudo here to experiment). Local clients use the standard ports.

- Standard ports (993/465/443) are not used (DECISIONS C1).
- No real device was driven here; the checklist is for Matt.
- tls.ini is read at start: a renewed Tailscale cert needs a restart of `dev:clients`.
- HTTP Basic logins (DAV) log `auth ok` without a connection id (no session id reaches the authenticator from HTTP).
- ManageSieve logs "auth ok" twice (its own line and the authenticator's).

## Re-run

```sh
npm run dev:clients
node examples/clients/check.ts        # --local against a --local server
node --test packages/kernel/haraka/test/clients-knobs.test.ts packages/services/auth/test/log-ids.test.ts packages/protocols/imap/test/session-multi.test.ts
```
