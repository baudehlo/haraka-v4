# sec-access: authorization and isolation findings

Scope: cross-account and cross-tenant access through every protocol, the SharingService views, shared accounts and
send-as/on-behalf, Sieve, quotas, iMIP inbound, directory enumeration (task of 2026-12-01). Findings stay in this
repo. Severity is CVSS-style: who can attack (unauthenticated internet, authenticated user, tenant admin), what it
reaches (another user, another tenant), what it breaks (confidentiality, integrity, availability).

Attackers considered: an unauthenticated internet sender; an authenticated user attacking other users of its tenant;
a tenant admin attacking other tenants; malicious message content; a malicious remote server (its DNS and DKIM).

## Findings

| Id | Severity | Class | Status |
| --- | --- | --- | --- |
| SA1 | High | Directory identifiers a tenant admin may write | Fixed |
| SA2 | Medium | Sender checks on JMAP submission paths | Fixed |
| SA3 | Medium | Reading our own Authentication-Results (iMIP alignment) | Fixed |
| SA4 | Medium | Quota enforcement point | Fixed |
| SA5 | Low | Script-chosen From on server-generated mail (Sieve) | Fixed |
| SA6 | Low | Cookie sessions on WebSocket handshakes (JMAP push and API) | Fixed |

### SA1: a tenant admin claims another tenant's addresses and logins (High)

- **Attack.** A `tenant-admin` of tenant A POSTs or PATCHes a principal with `emails: ["*@b.example"]` (or
  `ceo@b.example`, any unused address in tenant B's local domain), or with `name: "bob@b.example"` where that is B's
  user's address.
- **Impact.** A `*@domain` entry is a send right (`ownsAddress`): A's user submits as anyone@b.example over SMTP and
  JMAP, DKIM-signed with B's key. The address is also a delivery target for unused mailboxes of B. A login in address
  form wins over the address in `SqlDirectory.lookup` (login first, then email), so `SharingService.sendAs`,
  `resolveGrantee` and SASL all resolve `bob@b.example` to A's principal: send-as B's user, and B's user signing in with
  the address hits A's principal. Cross-tenant integrity; needs only a tenant-admin role (CVSS ~8: network, low
  complexity, high privileges in one tenant, scope change).
- **Root cause.** `AdminApi.#checkPrincipalInput` forced the tenant field but never checked the identifiers. The
  directory kept logins and addresses in two namespaces that `lookup` reads as one.
- **Fix (the class: every identifier a principal is found by).** `#checkPrincipalInput` (the one gate of POST and
  PATCH) refuses, for non-operators, any address or address-form login outside the caller's tenant domains and any
  member outside its tenant. `SqlDirectory.upsertPrincipal` (every writer: admin API, CLI, MCP operator tools, admin UI)
  refuses a login equal to another principal's address and an address equal to another principal's login
  (`DIRECTORY_CONFLICT`), on SQLite and Postgres.
- **Sites.** POST/PATCH `directory/principals` (emails, name, members); domain catch-all was already checked
  (`#managed`); aliases were already checked (`#domainFor`).
- **Tests.** `packages/services/auth/test/admin.test.ts` "cannot claim another tenant's addresses, logins or members";
  `conformance/auth/directory-kit.ts` principals test (both drivers).
- **Residual.** Existing rows written before the fix are not re-validated; `haraka` has no directory verify for
  collisions. A tenant admin can still create bare logins (`admin`) in the global login namespace (squatting, not
  access). Alias targets may name other tenants' addresses (that is forwarding, not access).

### SA2: JMAP submission skipped the Sender check; MDN/send trusted a stale identity (Medium)

- **Attack 1.** A user writes `Sender: ceo@bank.example` (or several Sender fields, or an unparsable one) on an Email
  and submits it with an explicit envelope. EmailSubmission checked From and MAIL FROM but kept any Sender unless it
  sent on behalf. SMTP submission (`checkHeaders`) refused the same message.
- **Attack 2.** A user with a send-as right creates an Identity with the owner's address; the owner revokes the right.
  EmailSubmission re-checks From per send, but MDN/send wrote `From: <identity.email>` unchecked (with
  `finalRecipient` set to the user's own address), so the user still sent mail as the owner.
- **Impact.** Authenticated user spoofs a Sender/From through our DKIM-signed relay. Integrity, one tenant or outside.
- **Root cause.** The single rule (`checkSubmission` / `submissionRight` in `@haraka/store` sharing/submission.ts) was
  not applied to every address field on every JMAP path.
- **Fix.** EmailSubmission: on-behalf still replaces any Sender (`withSender`); otherwise a Sender must be exactly one
  field with one mailbox the user may send as (`submissionRight` + `usableIn`), else `forbiddenFrom`. MDN/send checks
  its identity's address with the same rule at send time.
- **Sites (every path that puts a user-chosen address in From/Sender).** SMTP submission (`checkHeaders`, already),
  JMAP EmailSubmission (fixed), MCP `mail_send` (through EmailSubmission), JMAP MDN/send (fixed), Identity/set
  (already, at creation), Sieve vacation/notify (SA5), iMIP outbound (sound: From derived from the user's own
  addresses, organizer role only for own addresses, `planChange`).
- **Tests.** `packages/protocols/jmap/test/submission-envelope.test.ts` "refuses a Sender …" (4 shapes);
  `packages/protocols/jmap/test/sharing-api.test.ts` "reads and refuses identities …" (MDN/send after revocation).

### SA3: forged iMIP alignment through text in Authentication-Results (Medium)

- **Attack.** An internet sender mails a victim an iMIP CANCEL or REQUEST `From: boss@partner.example` with a
  DKIM-Signature by its own domain and selector `s=dmarc=pass` (no valid key needed). mailauth writes
  `dkim=fail (bad signature) header.i=@evil.example header.s="dmarc=pass"` into our Authentication-Results (probe,
  mailauth 8.1.0). `alignedFrom` matched `/\bdmarc=pass\b/` anywhere in the field, so the message counted as aligned
  (RFC 6047 §5) and was applied: a meeting organized by partner.example is cancelled or moved in the victim's calendar;
  a REPLY changes an attendee's PARTSTAT. A selector with spaces (`"x header.d=partner.example y"`) faked the DKIM
  branch the same way.
- **Impact.** Unauthenticated, network, low complexity; integrity of calendars (phishing via a trusted organizer).
- **Root cause.** A substring match over a structured header: comments and quoted strings (sender-controlled) were
  read as results, and DMARC pass was accepted for any header.from.
- **Fix.** `resinfos` parses the field per RFC 8601 §2.2: comments dropped, quoted strings only inside values,
  `;` inside quotes not a separator. Aligned = `dmarc=pass` with `header.from` = From domain, or `dkim=pass` with
  `header.d` = From domain. The only reader of Authentication-Results in the tree.
- **Tests.** `packages/protocols/dav/test/itip.test.ts` "reads only method results and properties …" (the mailauth output
  above and 11 more forgeries).
- **Residual.** Trust in the first field relies on `smtp.ini [headers] clean_auth_results` (default true) or the
  `auth_results` policy running; with both off, any sender's field is first.

### SA4: the mail quota held only at SMTP delivery (Medium)

- **Attack.** A user (or a sharee with `i`) APPENDs over IMAP, COPYs, imports or creates Email over JMAP past the
  directory's STORAGE/MESSAGE quota. Only `@haraka/deliver` compared usage with the limit.
- **Impact.** Authenticated user fills the server's disk without bound (availability for every tenant); a sharee
  fills the owner's account beyond its quota.
- **Fix.** `StoreServiceOptions.quota` (the directory's limits; composed in `packages/kernel/haraka/src/store-service.ts`) is
  enforced by the `StoreService` account store on `append`, `copy` (not move) and `replace` (growth only), the one
  layer every protocol, the sharing views and delivery write through. IMAP maps it to `NO [OVERQUOTA]`, JMAP to
  `overQuota`, delivery to `552 5.2.2` (all mappings existed). Usage is the owner's, so sharees are charged to the
  owner (SH10).
- **Tests.** `packages/storage/store/test/engine.test.ts` "enforces the account quota …"; `packages/kernel/haraka/test/quota.test.ts`
  (owner and sharee through the composed server).
- **Residual.** Concurrent appends can overshoot by the writes in flight (the check reads usage, then writes). JMAP
  uploads and IMAP streamed literals write blobs before any message exists; unreferenced blobs are GC'd after the
  grace period, so a user can hold up to `maxSizeUpload × maxConcurrentUpload` per request burst for that time.
  Groupware data counts against mail's STORAGE only in the groupware direction (D28).

### SA5: Sieve vacation/notify `:from` could add a forged second address (Low)

- **Attack.** `vacation :from "me@own.example, ceo@bank.example"`: `ownFrom` checked only the first address and wrote
  the whole value into From.
- **Fix.** `ownFrom` accepts `:from` only as exactly one mailbox that is one of the owner's addresses.
- **Tests.** `packages/protocols/sieve/test/runner.test.ts` "builds a quoted-printable vacation with the allowed :from".

### SA6: a same-site page could drive the JMAP WebSocket with the user's cookie (Low)

- **Attack.** A page on another origin of the same site (`*.example.com`: a user page, an XSS on a sibling host) opens
  `wss://mail.example.com/jmap/ws`. The browser sends the `SameSite=Strict` session cookie (same site), and the
  handshake is a GET, so `WebAuth` skipped its Origin and CSRF checks; WebSocket has no CORS. The page then runs any
  JMAP request (read, send, delete) as the user (RFC 6455 §10.2 asks servers to check Origin).
- **Fix.** `WebAuth` (the one cookie check every HTTP surface uses) treats a request with `Upgrade` like an unsafe
  method: same origin (or a configured `origins` entry) required; the token cannot be sent on a handshake, so only the
  origin is checked. The JMAP upgrade builds the request URL with `https` on TLS sockets, so a same-origin handshake
  without `publicUrl` still matches.
- **Sites.** The JMAP WebSocket is the only `upgrade` mount; EventSource and downloads are GETs whose cross-origin
  responses CORS (`*`, no credentials) keeps unreadable.
- **Tests.** `packages/services/auth/test/web.test.ts` "a WebSocket handshake with the cookie must come from the same origin".
- **Residual.** A WebSocket stays open after its session is revoked or the principal disabled (checked at the
  handshake only).

## Checked and sound

| Area | Why |
| --- | --- |
| SharingService views (mail) | Every `MailView` method checks the actor's rights per call (`need`, `rightsOf` re-read when the mailbox modseq moves); unknown answers as missing (rule 2); `openPart` reads a blob only through a readable mailbox holding it; `searchAccount` filters to `r` mailboxes; `changesSince` and `watch` drop invisible changes. |
| Tenant isolation in sharing | `SharingCore.reaches` (other tenant sees nothing whatever an ACL says), `accounts()` skips other tenants' owners, `checkTarget` refuses foreign/disabled/non-target grantees with one answer, `resolveGrantee` one answer for unknown and foreign. |
| JMAP account ids | `resolve` and `mailAccount` (upload/download) accept only the own account or one `accessible` lists; views do the rights. Blob ids are content hashes but reachable only by reference (`resolveBlob`: this account's uploads or its visible emails); uploads are per user and account. Email/submission reads only emails in the account's view. |
| JMAP principals, directory book, DAV principal search | Filtered to the actor's tenant, disabled and non-shown kinds dropped; other tenants' principals answer as missing. |
| Push | EventSource/WebSocket subscribe to the accounts `accessible` lists and follow `watchAccess`; MailView.watch filters beacons by rights. |
| POP3, ManageSieve | Account from the authenticated identity only; POP3 stays the own INBOX (SH23). |
| SASL authzid | `authorize` requires the authzid to resolve to the same principal (PLAIN, SCRAM, EXTERNAL, OAUTHBEARER); shared principals never authenticate. |
| Sieve fileinto other accounts | `sharedFolders.target` opens through `SharingService.openMail` and needs `p` (`postTarget`); quota is the owner's. |
| iMIP inbound rules | REPLY changes only the attendee equal to the From and only on the organizer's copy; REQUEST/CANCEL only from the stored organizer, never older SEQUENCE. |
| iMIP outbound | Organizer scheduling only when ORGANIZER is one of the user's addresses (`planChange`); From derived from own addresses; delegates add SENT-BY/Sender. |
| MCP | `admin` scope only for operators; operator tools call the admin API with the caller's own session (its role checks apply); user tools ride JMAP. |
| Admin API ids | `#managed` answers 404 for other tenants' principals and 403 for operators; domains and aliases checked by tenant. |

## Not covered in this round

DAV handler hrefs, mounts and proxy principals in depth (`groupware-view.ts`, `handler.ts` resolve); IMAP ACL commands
and cross-namespace COPY/MOVE beyond the view; WebSocket push request path; SearchSnippet; JMAP Email/copy across
accounts; LDAP directory; the admin UI. The SharingService matrix suites (`conformance/sharing/`) already run 825
cases per driver.
