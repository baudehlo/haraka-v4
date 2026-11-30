# WP-D0: choices the plan leaves open

Research 09 decides the architecture (native implementation, bytes plus a derived index, own parsers, draft-35 behind
a flag, no sharing). These are the choices it leaves open. Each row: my choice and the main alternative; the why and
how to change it are in [DECISIONS.md](DECISIONS.md).

| # | Question | Choice | Alternative |
| --- | --- | --- | --- |
| 1 | Is the store API global or per account? (09 §4 sketch is global) | Per account: `GroupwareService.open(account)` (D2) | Global `CollectionId`s |
| 2 | What is a sync token / JMAP state? | One counter per account for all groupware, apart from mail MODSEQ (D3) | A counter per collection |
| 3 | Which id appears in DAV URLs? | The `AccountId` (D6) | The login name or address |
| 4 | How unique must a UID be? | Per address book; per account for calendars (D11) | Per calendar collection |
| 5 | JSCalendar 1.0 (RFC 8984) or 2.0? | 2.0 (jscalendarbis-24), as draft-35 uses; no Task, so VTODO has no JSON view yet (D14) | 1.0 with Task |
| 6 | How much of RFC 3744? | Owner and authenticated privilege sets, current-user-privilege-set only (D17) | Full ACLs |
| 7 | Where does iMIP inbound run? | A native plugin on `delivered_local`, after the mail is stored (D19) | A new deliver hook before storage |
| 8 | What does iMIP inbound apply by default? | Updates to existing events from aligned senders; new invitations wait (D20) | Auto-add every invitation |
| 9 | Where do object bytes live? | In the object row, 10 MiB limit (D24) | The blob store |
| 10 | Is JMAP Calendars on by default? | Yes, behind `jmap.ini [calendars] enabled`; one calendar per event (D16) | Off until the RFC is published |
| 11 | Does calendar/contacts data count toward the quota? | Yes, the account's storage quota (D28) | A separate quota, or none |
| 12 | How do JMAP Contacts' existing cards move? | Into the default address book on first open (D29) | Dual reads |
