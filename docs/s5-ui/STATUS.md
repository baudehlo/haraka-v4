# s5-ui STATUS

Branch `s5-ui`. WP-S5 of [docs/s0-share/DESIGN.md](../s0-share/DESIGN.md) §7. Decisions: [DECISIONS.md](DECISIONS.md).
Shared-file requests: [requests.md](requests.md).

## Admin UI: done

- Account page of every account with a store account: a card to give people and groups (or everyone in the tenant)
  access with a level per kind (mail, calendars, contacts) and a send right (as / on behalf), change and remove it;
  the read/unread (seen) mode. Shared accounts call it "Who can use this mailbox", people "Delegation".
- Shared accounts are created without a password (SH9); their page has no password cards.
- Groups: LDAP groups are read-only. Refusals from the server are shown in plain words.
- Store fixes (with rows in docs/wp0/changes.md): admins in scope create a missing account when they manage it (a new
  shared account has none until then); operators resolve grantees in any tenant.
- `@haraka/core/rights` subpath export for the browser bundles.

Tests: `packages/admin-ui/test/sharing.test.ts` (models, and the client against the real server: a new shared
account in a tenant, a group by address, seen mode, refusals, a user's own delegation), `test/rights-bundle.test.ts`,
`e2e/sharing.spec.ts` (shared mailbox and delegation in the browser), `conformance/sharing/invariants-kit.ts` (the two
store fixes, memory/SQLite/Postgres).

## Webmail: next

Needs s3-jmap (Principal, ShareNotification, shareWith/myRights, session accounts, Delegation/get|set).

## Re-run

```sh
node --test packages/admin-ui/test/sharing.test.ts packages/admin-ui/test/rights-bundle.test.ts \
  packages/store/test/sharing-memory.test.ts
npm run e2e -w @haraka/admin-ui
npm run ci
```
