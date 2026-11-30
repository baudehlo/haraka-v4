# d7-jmapcal STATUS

Branch `d7-jmapcal`. Owns `packages/jmap/src/calendars/**`, `packages/jmap/src/contacts.ts`, their tests and this
directory; the groupware wiring in `packages/jmap/src/{server,service,config}.ts` and `push/hub.ts`.

## Done

- JMAP Contacts (RFC 9610) on the groupware store: AddressBook ⇄ collection, ContactCard ⇄ vCard 4.0 object,
  `/changes` from the store token, query/queryChanges, move between books, CardDAV writes visible, D29 migration of
  metadata cards (idempotent), autosaved recipients.
- Push of AddressBook/ContactCard from the store's `gw:<account>` beacons.

## Gaps

- See the calendars section (in progress).

## Re-run

```sh
node --test packages/jmap/test/contacts.test.ts packages/jmap/test/contacts-store.test.ts packages/jmap/test/calendars/*.test.ts
node --test --experimental-test-coverage --test-coverage-include='packages/jmap/src/**' packages/jmap/test/*.test.ts packages/jmap/test/calendars/*.test.ts packages/jmap/test/push/*.test.ts
npm run ci
```
