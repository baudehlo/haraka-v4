# s5-ui requests for shared files

- `CHANGELOG.md`: under the unreleased section, add
  - `feat(admin-ui): shared mailboxes, account shares, delegation`
  - `feat(core): export the rights model as @haraka/core/rights`
  - `fix(store): admins create a missing account they manage`
  - `fix(store): operators resolve grantees of any tenant`
- Root guard against test artefacts (N11): after `npm run test:coverage` in `npm run ci`, fail when
  `git status --porcelain --untracked-files=all` lists new files (e.g. a test starting the store service with the
  default relative `store/search` dir wrote `store/search/**.fts.sqlite` into the cwd; fixed in
  `packages/services/admin-ui/test/support/server.ts`). A step in `tools/coverage/run.ts` or a `ci:clean` script would do.
