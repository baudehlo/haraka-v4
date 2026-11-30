# x-readme STATUS

Branch `x-readme`. A README.md for every package under `packages/` (39), in one shape: title and placement, What it
does, Public API, Configuration, Standards, Depends on / used by, Tests, Limits and gaps. No source changes.

## Done

- All 39 READMEs written from `src/` (exports, service factories, config shapes), tests, package.json and the agent
  docs; the six existing READMEs (admin-ui, blob-fs, blob-s3, external, notify, webmail) extended, correct content kept.
- Stale STATUS gaps were checked against the code and left out when fixed (e.g. ctx.delivery, srsReverse, JMAP Sieve
  mounting, COMPRESS in wire, DAV quota after the main merge).
- Checks: every relative link and repo path in the READMEs exists; every Public API name and config key appears in
  the package source. `npm run lint`, `npm run format:check` and `npm run ci` pass.

## Gaps

- The root README has no packages section, so no link list was added.
- READMEs describe main as of the last merge; groupware, dav, jmap, store*, legacy, plugin-bundled, haraka and auth
  were being changed by other agents.

## Re-run

```sh
npm run lint && npm run format:check   # markdown is not formatted by Biome
```
