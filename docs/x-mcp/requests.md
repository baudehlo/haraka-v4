# x-mcp requests (shared files and other owners' packages)

1. **CHANGELOG.md** (root), under the unreleased section:
   - `feat(mcp): MCP server at /mcp with mail, calendar tools`
   - `feat(auth): OAuth 2.1 authorization server`
   - `feat(jmap): JmapServer.call for in-process requests`
2. (done by x-mcp) **Quickstart** (`packages/kernel/bundle/src/quickstart.ts`, owner s-admin/bundle): add `'@haraka/mcp'` to `SERVICES`
   after `'@haraka/jmap'`, and write `config/mcp.ini` with `ini({ main: { enabled: true, public_url: url } })`.
   Add `@haraka/mcp` to `packages/kernel/bundle/package.json` dependencies so an install resolves it.
3. (done by x-mcp) **examples/suite/config**: add `@haraka/mcp` to `services` after `@haraka/jmap`, and a `mcp.ini` with
   `[main]` `enabled=true`.
4. (skipped, parent) **Autoconfig** (`packages/services/autoconfig`, s-admin): optionally announce the MCP URL (`https://<host>/mcp`) beside the
   JMAP session URL, e.g. in the Apple profile comment or a `mcp` key of the JSON Autodiscover answer. Not required:
   MCP clients discover OAuth from `/mcp` itself.
5. (admin-ui done by x-mcp; webmail by d8-webcal) **Webmail settings** (`packages/services/webmail`) and **admin-ui** user page: a "Connected apps" list from
   `GET /api/v1/me/oauth/grants` (fields `id`, `client`, `scopes`, `createdAt`, `lastUsedAt`) with a Disconnect button
   (`DELETE /api/v1/me/oauth/grants/<id>`, cookie + `X-CSRF-Token`); operators: `GET/DELETE /api/v1/oauth/grants`
   with `?principal=<id>`. The API is in `@haraka/auth`; I can build the admin-ui part if wanted.
6. **docs/decisions/README.md**: add `docs/x-mcp/DECISIONS.md` to "Decisions by area".
7. **CHANGELOG.md** (Unreleased): `feat(mcp): Sieve that sends needs mail:send` and
   `feat(sieve): sendingCommands, includedScripts`.
