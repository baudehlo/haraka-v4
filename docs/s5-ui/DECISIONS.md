# s5-ui decisions

WP-S5 of [docs/s0-share/DESIGN.md](../s0-share/DESIGN.md) §7: the sharing UI in the admin UI and the webmail. The
sharing model is s0-share's (SH1–SH46); these are the UI's own choices.

| # | Decision | Why | Alternative | How to change |
| --- | --- | --- | --- | --- |
| U1 | The browser bundles import the rights model from `@haraka/core/rights`, a subpath export of `rights.ts` | One rights table for server and UI; the core index pulls Node built-ins into the bundle. `admin-ui/test/rights-bundle.test.ts` fails if `rights.ts` ever reaches one | A copy of `PRESETS` in each UI | `packages/core/package.json` exports |
| U2 | Rights are chosen as plain-word levels per kind, mapped 1:1 to `PRESETS` (mail: Can read / Can read, file and delete / Full control; calendar: free/busy only / Can view / Can edit and respond to invitations / Full control; contacts: Can view / Can edit / Full control). Rights set elsewhere (IMAP SETACL, DAV) show as `Custom (letters)` and are kept unless the user picks a level | Users and admins think in levels, not RFC 4314 letters; the presets already encode the ties (SH39) | Checkboxes per letter | `LEVELS` in `admin-ui/src/sharing.ts` |
| U3 | Account shares are managed on the account page: "Who can use this mailbox" for shared accounts, "Delegation" for people, with the seen mode below | The account is the unit of an account share (SH11); operators and tenant admins find them where they manage the account | A separate Sharing section | `ui/sharing.tsx` |
| U4 | A new grant on a shared account starts at Mail: Can read, file and delete; Calendars: Can view; Send as. On a person it starts with nothing | A team mailbox is nearly always used that way; delegation should be a deliberate choice | Start empty everywhere | `fresh()` in `ui/sharing.tsx` |
| U5 | Shared accounts are created without password fields, and their page has no password or app-password cards | SH9: they cannot authenticate | Hide nothing and let the server refuse | `ui/accounts.tsx` |
| U6 | The grantee is sent as typed (an address, or `anyone`); the server resolves it. Its single refusal (404, SH6) is shown as "X cannot be given access: only people and groups of this account's tenant can" | The server is the authority on targets and must not let principals be enumerated; the message lists what is allowed instead of guessing what was wrong | Resolve through the directory API in the browser and check the target there | `shareProblem` |
| U7 | LDAP groups (principal ids `ldap:…`) show their members read-only, with a note to change them in the directory | The LDAP directory is read-only (s-auth); edits would fail with 405 | Let the edit fail and show the error | `readOnlyPrincipal` |
