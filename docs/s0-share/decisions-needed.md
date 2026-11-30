# WP-S0: choices the design docs leave open

The research set (00, 07, 08) names sharing (07 §4.3 "shared mailboxes", 08 "ACL (4314)") but decides none of it.
These are the choices this freeze makes. Each row: my choice and the main alternative; the why and how to change it
are in [DECISIONS.md](DECISIONS.md). Rows marked **review** are the ones most worth Matt's look.

| # | Question | Choice | Alternative |
| --- | --- | --- | --- |
| 1 | **review** What is stored? | RFC 4314 letters for all three kinds; JMAP/DAV computed (SH1) | JMAP rights objects or RFC 3744 ACEs |
| 2 | How are calendar-only rights spelled? | Site digits `0` free/busy, `1` RSVP, `2` write-own (SH37) | Overload `p`/`k` |
| 3 | What do ACLs name? | Principal ids and `anyone` (tenant-wide); logins only on the wire (SH2) | Login names, as RFC 4314 shows them |
| 4 | Negative rights? | No (SH3) | RFC 4314 `-name` entries |
| 5 | **review** Who may grant? | Owner; `a` holders only rights they hold (SH4) | RFC 4314 plain `a` |
| 6 | May users share with `anyone`? | Off by default; admins may (SH6) | On |
| 7 | **review** How are delegation and team mailboxes granted? | Account shares: per-kind templates written to every object, plus a send right; checks read only object ACLs (SH11) | Account-level rights evaluated at check time |
| 8 | Send as or on behalf? | Both, per account share; on-behalf adds Sender (SH12) | Send right per Identity |
| 9 | Can a shared account log in? | Never (SH9) | Optional password |
| 10 | **review** Where is the access check? | One `SharingService`; views with the store API; every protocol, own account included (SH14) | Checks in each protocol |
| 11 | Where do ACLs live? | With the object in the owner's account; a global index only for discovery (SH15) | A global ACL table |
| 12 | **review** \Seen in shared mailboxes? | Per user for individual accounts, shared for shared accounts, settable per account (SH19, SH20) | Always per user (Cyrus default) or always shared |
| 13 | Calendar per-user data? | Per jmap-calendars §4.3/§5.4, DAV gets the sharee's VALARMs (SH21) | Owner's alarms for everyone |
| 14 | IMAP namespace names? | `Other Users/`, `Shared Folders/`, configurable (SH22) | `#user/`, `#shared/` |
| 15 | Which shared accounts are in the JMAP session? | Subscribed ones (RFC 9670 MUST); direct grants auto-subscribe (SH24, SH25) | All accessible |
| 16 | How do owners manage delegation in the webmail? | Vendor JMAP `Delegation/get|set` (SH27) | REST under `/api/v1/me` |
| 17 | **review** How do DAV clients see shares? | Mounted in the sharee's own home, plus the owner's URLs (SH30) | Owner's URLs only |
| 18 | DAV sharing protocol? | draft-pot share-resource and CS:share, instant; no ACL method (SH31) | Invitation flow; RFC 3744 ACL |
| 19 | Calendar delegation? | calendar-proxy-read/-write as views of account shares; SENT-BY scheduling (SH32, SH33) | No proxy support |
| 20 | Company directory? | Virtual read-only address book from the directory (SH34) | A synced shared account |
| 21 | **review** Enforce From on SMTP submission? | Yes, on submission listeners by default (SH35) | Off by default |
| 22 | Sieve into another's folder? | Needs `p`; keep on failure (SH36) | Needs `i` |
| 23 | Free/busy between colleagues? | Default template `anyone: 0` per new account (SH13) | Only with explicit grants |
