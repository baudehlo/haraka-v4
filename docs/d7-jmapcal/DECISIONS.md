# d7-jmapcal decisions (WP-D7)

Each row: the decision, why, the main alternative, how to change it. Sources: RFC 8620, RFC 9610, RFC 9553, RFC 9555,
RFC 9982, draft-ietf-jmap-calendars-35, draft-ietf-calext-jscalendarbis-24 (IETF archive, 2026-11-30) and the d0-dav
decisions. No server source code was read.

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| J7-1 | JMAP Contacts and Calendars need the groupware service (`groupwareServiceRef`). Without it neither capability is advertised and the methods do not exist | d0-dav D29: one store for CardDAV and JMAP, no dual reads | keep the metadata contacts as a fallback | `groupware` in `createJmapServer` |
| J7-2 | AddressBook = an `addressbook` collection, ContactCard = one vCard object; the JMAP id is the `CollectionId` / `ObjectId` | the store ids are stable across MOVE and display-name changes (d0-dav `ids.ts`) | JMAP-owned ids mapped to names | `contacts.ts` |
| J7-3 | A card belongs to exactly one address book: `maxAddressBooksPerCard` is 1 | one DAV resource per collection; RFC 9610 allows a limit | copies in several books | `bookIdArg` in `contacts.ts` |
| J7-4 | Cards are written as vCard 4.0 through the codec (`fromJSContact`), JSContact 2.0 out (1.0 accepted, d0-dav D15) | CardDAV clients read the same bytes; RFC 9982 | store JSContact JSON | `putCard` |
| J7-5 | A Media `blobId` with no `uri` gets a `data:` URI with the blob bytes; the `blobId` stays | CardDAV clients cannot fetch JMAP blobs; RFC 9610 §3 lets either be sent | managed blob URLs | `checkMedia` |
| J7-6 | One card per `uid` in the account (checked by JMAP; the store checks per address book only) | RFC 9610 §3 MUST; RFC 6352 allows the same UID in two books | per book | `byUid` in `contacts.ts` |
| J7-7 | The default address book and the default calendar cannot be destroyed (`forbidden`); move the default first | the store re-creates no defaults (d0-dav D22); a client would be left without one | allow and leave no default | `bookSet`, `calendarSet` |
| J7-8 | State of AddressBook, ContactCard, Calendar and CalendarEvent = the account's groupware token (d0-dav D3) written `g<token>` | the prefix keeps a pre-migration contacts state (a mail MODSEQ stamp) from being read as a token | the bare number | `gwState`/`parseGwState` in `calendars/gw.ts` |
| J7-9 | Push: each kind's state is the newest beacon token for that kind (start: the account token), so a calendar change does not push AddressBook/ContactCard | one counter for both kinds (D3) would otherwise push every type on every change; /get still answers the account token, which a client only uses to call /changes | push the account token for every type | `Groupware.kindTokens` |
| J7-10 | D29 migration runs on the account's first groupware open by JMAP (any contacts/calendars call, push, autosave). Old default book → the store's default address book (name, description, order, subscription copied); other books → collections `jmap-<old id>`; each card → `<old id>.vcf` in its first surviving book, else the default; origin `import`. Writes overwrite and the metadata entries are deleted last, so an interrupted run repeats without duplicates | idempotent without a marker | a migration marker in metadata | `migrateMetadataContacts` |
| J7-11 | Autosaved recipients (s-jmap J30) live in an address book named `autosaved` (display name "Autosaved"); a recipient is skipped when any card has the address (store e-mail index) | the store index answers the lookup without reading every card | scan all cards | `autosaveRecipients` |
