# sec-access decisions

| Id | Decision | Why | Main alternative | How to change |
| --- | --- | --- | --- | --- |
| SD1 | Mail quota is enforced in `StoreService` (append, copy, replace) from `StoreServiceOptions.quota` | The one layer every protocol, sharing view and delivery writes through | Check in each protocol (IMAP, JMAP, Sieve, delivery) | Drop the `quota` option in `packages/kernel/haraka/src/store-service.ts` |
| SD2 | JMAP on-behalf still replaces a client Sender; otherwise a client Sender must pass `submissionRight` | Keeps s3-jmap's on-behalf behaviour; closes the unchecked case | Refuse every client Sender on on-behalf (the SMTP rule) | `send()` in `packages/protocols/jmap/src/mail/submission.ts` |
| SD3 | iMIP alignment needs `dmarc=pass` with `header.from` = From domain (or `dkim=pass header.d` = From domain) | DMARC pass for another domain is not alignment | Accept any dmarc=pass (old behaviour) | `alignedFrom` in `packages/protocols/dav/src/scheduling/inbound.ts` |
| SD4 | The directory refuses a login equal to another principal's address (and the reverse) | `lookup` reads both namespaces; one identifier must name one principal | Make `lookup` prefer addresses | `upsertPrincipal` in `packages/services/auth/src/directory/sql.ts` |
| SD5 | A tenant admin may name only its tenant's domains in addresses and address-form logins, and only its principals as members | Addresses are send rights and delivery targets | Check only `*@domain` entries | `#checkPrincipalInput` in `packages/services/auth/src/web/admin.ts` |
