# x-layout: package directories grouped

Decision N19 (docs/decisions/README.md); the table and the list of globs that know the layout are in
docs/dev/README.md (Repo layout).

- Commit 1: `git mv` only (every file R100), so `git log --follow` keeps history.
- Commit 2: every path fix: workspaces + lockfile (semantically unchanged), test/coverage/tsconfig/biome globs, the
  100% `full` list, tools (build reads `workspaces` through `tools/lib/workspaces.ts`; coverage groups are now
  `packages/<group>/<name>` and `plugins/<name>`; redos sources), relative imports and `import.meta.dirname` paths
  (moved files are one level deeper; plugins keep their depth), the bundle Dockerfile (also copies `plugins/`), docs.
- Check: no `packages/<old-name>` left outside CHANGELOG history (one intended hit: the rejected alternative in N19).

Re-run: `npm run ci`; `docker build -f packages/kernel/bundle/docker/Dockerfile -t haraka:4 .`
