# x-milter requests

Done on this branch (s-server finished): `HeaderEditor.insert`, `MessageBody.replaceBody` (core, haraka, the
mailauth/outbound test kits, docs/wp0/changes.md row), `...externalPlugins` in `builtinPlugins`, and
`@haraka/external` in `packages/kernel/haraka/package.json`.

## CHANGELOG.md (Unreleased)

- feat(external): Postfix policy delegation client
- feat(core): HeaderEditor.insert, MessageBody.replaceBody
- feat(external): MTA Hooks client (HTTP, NDJSON)

## Noticed, not changed

- `RemoteInfo.host` is `Unknown`/`NXDOMAIN`/`DNSERROR` when the PTR lookup fails (session.ts, v3's values); WP0 says
  null. Not a one-line change: v3 plugins read those strings (DECISIONS X17).
