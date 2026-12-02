# x-layout: package directories grouped

Decision N19 (docs/decisions/README.md); the table and the list of globs that know the layout are in
docs/dev/README.md (Repo layout).

- Commit 1: `git mv` only (every file R100), so `git log --follow` keeps history.
- Commit 2: every path fix: workspaces + lockfile (semantically unchanged), test/coverage/tsconfig/biome globs, the
  100% `full` list, tools (build reads `workspaces` through `tools/lib/workspaces.ts`; coverage groups are now
  `packages/<group>/<name>` and `plugins/<name>`; redos sources), relative imports and `import.meta.dirname` paths
  (moved files are one level deeper; plugins keep their depth), the bundle Dockerfile (also copies `plugins/`), docs.
- Check: no `packages/<old-name>` left outside CHANGELOG history (one intended hit: the rejected alternative in N19).
- `npm run ci` green at dfd8cad: 5,968 pass, 0 fail, 1 skipped; coverage gate ok, build ok. Main has 5,967: the one
  new test is import-all's `loads tools/lib/workspaces.ts`; every other test name maps 1:1. The coverage groups and the
  100% list cover the same files as main (tools has one more file).
- Flakes seen under load, each passing alone and in the next run: store-postgres `concurrency.test.ts` (connect
  ETIMEDOUT to its container), auth `ldap-decoy.test.ts` "an empty password binds nothing" (unbind ordering).
- Docker: the image builds from `packages/kernel/bundle/docker/Dockerfile`; `conformance/admin/docker/smoke.ts` passes
  quickstart, HTTPS /admin and /webmail, read-only root. Its SMTP step fails with `550 5.7.1 Message has no From
  address`: the smoke message has no From header since the submission sender check (d1c33c2). That failure is older
  than this change and the script was not changed here.
- `workers-linux.test.ts` runs inside `npm run ci` (Docker is present) and passed.

Re-run: `npm run ci`; `docker build -f packages/kernel/bundle/docker/Dockerfile -t haraka:4 .`
