# m-adminui STATUS

Branch `m-adminui`. Roles on the admin UI's New account form (`packages/services/admin-ui`), `haraka auth user role`
and roles in `user list` (`packages/services/auth`), and two CLI fixes in `packages/kernel/haraka`: `config check`
on a directory that does not exist, and the iconv notice (loaded by `packages/kernel/legacy` with the first message).

Decisions: [DECISIONS.md](DECISIONS.md). Changelog requests: [requests.md](requests.md).

## Done

- `ui/accounts.tsx`: `RoleFields` (shared with the account page) on the New account form; `roles` on POST. E2E:
  an operator creates an operator in one step; a tenant admin creates a tenant admin and is offered no Operator box.
- `auth` CLI: `user role <login> --add <role>... --remove <role>...` (unknown role or neither flag: usage error, exit 2);
  `user list` ends with the roles when the account has any. README updated.
- `haraka config check -c <dir>`: exit 1 and `config directory <dir> does not exist (haraka quickstart <domain> writes one)`.
- `@haraka/legacy` `Transaction` loads haraka-email-message lazily: `haraka --version`, `--help`, `config check` and the
  queue flags print nothing but their own text; the notice prints once, with the first message (legacy README).

## Verification

```sh
timeout 120 npm run test:file -- packages/services/auth/test/cli.test.ts packages/kernel/haraka/test/cli.test.ts packages/kernel/legacy/test/compat.test.ts
npm -w @haraka/admin-ui run e2e
npm run ci
```

## Gaps

- Noticed, not changed: `haraka auth <unknown command>` opens the directory (creating `data/directory.sqlite` under
  `-c .`) before it reports the usage error; `haraka config check` in a directory without any config file still passes.
