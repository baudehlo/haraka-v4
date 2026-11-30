# x-mcp status

## Done

- `@haraka/mcp`: Streamable HTTP at `/mcp`, dual-era (2026-07-28 stateless + 2025-11-25/06-18/03-26 `initialize`),
  RFC 9728 metadata, 401/403 challenges with scopes, Origin check, per-token rate limit, audit line per call.
- User tools over `JmapServer.call`: mail (search, get, thread, mailboxes, draft, update, trash, send with MRTR
  confirmation), calendar (calendars, events expanded, free/busy, create/update/delete), contacts (search, create,
  update), Sieve filters (get, update with validation).
- `@haraka/auth`: OAuth 2.1 authorization server (code + PKCE S256, refresh rotation, RFC 8414, 9207, 7591, 7009,
  client ID metadata documents, consent page, grants API for users and operators).
- `@haraka/jmap`: `JmapServer.call`, `jmapServerRef`.
- Docs: [DESIGN.md](DESIGN.md), [DECISIONS.md](DECISIONS.md), [requests.md](requests.md), packages/mcp/README.md,
  docs/guide/ai-assistants.md.

## Numbers

- mcp tests: 42 (protocol, tools, service, SDK end-to-end over `createServer`); coverage lines 99.7 %, branches
  97 %, functions 98.8 %.
- auth OAuth tests: 10; auth package branches 97 %.

## Gaps / next

- Operator tools (admin scope, `haraka mcp` stdio): next milestone.
- Quickstart/suite enablement, webmail/admin-ui "Connected apps" UI: requested in requests.md.
- No resources, prompts or `subscriptions/listen`; legacy clients get no send confirmation (DECISIONS M3).

## Re-run

```sh
node --test 'packages/mcp/test/**/*.test.ts'
node --test packages/auth/test/oauth.test.ts packages/jmap/test/call.test.ts
```
