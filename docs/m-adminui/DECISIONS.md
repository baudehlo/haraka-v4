# m-adminui decisions

Each row: the decision, why, the main alternative, how to change it.

| # | Decision | Why | Alternative | How to change |
|---|---|---|---|---|
| M1 | The New account form offers the same Roles checkboxes as the account page: `operator` and `tenant-admin` to operators, `tenant-admin` only to a tenant admin, sent as `roles` on POST | One step to create an operator or a tenant admin; the server stays the bound (s-auth `#checkPrincipalInput` refuses `operator` from a tenant admin, admin.test.ts) | A role dropdown | `RoleFields` and `roleChoices` in `packages/services/admin-ui/ui/accounts.tsx` |
| M2 | `haraka auth user list` appends the roles as a last, comma-separated column and omits it for an account without roles; `user role` prints the principal as JSON, roles in the fixed order `operator`, `tenant-admin` | Four existing columns keep their positions for scripts; the omitted optional column follows `domain list` | A `-` placeholder for none | `user list` / `user role` in `packages/services/auth/src/cli.ts` |
| M3 | The "Using iconv-lite only" notice is left to haraka-email-message, which `@haraka/legacy` now loads with the first `Transaction` instead of at import | The notice belongs to message parsing; every CLI command printed it before its own output. A CJS module loads once per process, so it prints once, at the first message | Re-emitting it through the v4 logger at boot (keeps the noise); filtering `console.log` | `emailMessage` in `packages/kernel/legacy/src/transaction.ts` |
