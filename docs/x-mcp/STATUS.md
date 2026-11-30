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
- Operator tools (admin scope, operator role) over the admin API: queue stats/list/inspect/retry/discard, health and
  key metrics, DNS doctor, account list/create/disable, app-password reset, delivery results. In process via
  `httpDispatchRef` (new in `haraka`); `haraka mcp` serves them over stdio.
- Quickstart and examples/suite enable MCP; admin-ui shows "Connected apps" on My account and (operators) on each
  account, with Disconnect.
- Docs: [DESIGN.md](DESIGN.md), [DECISIONS.md](DECISIONS.md), [requests.md](requests.md), packages/mcp/README.md,
  docs/guide/ai-assistants.md.

## Numbers

- mcp tests: 42 (protocol, tools, service, SDK end-to-end over `createServer`); coverage lines 99.7 %, branches
  97 %, functions 98.8 %.
- auth OAuth tests: 10; auth package branches 97 %.

## Gaps / next

- Webmail "Connected apps" settings: d8-webcal builds it on the grants API.
- No admin-ui Playwright spec for Connected apps (the API clients are tested against the real server).
- `delivery_results` cannot look up by Message-ID (DECISIONS M22).
- No resources, prompts or `subscriptions/listen`; legacy clients get no send confirmation (DECISIONS M3).

## Re-run

```sh
node --test 'packages/mcp/test/**/*.test.ts'
node --test packages/auth/test/oauth.test.ts packages/jmap/test/call.test.ts packages/admin-ui/test/clients.test.ts
node --test packages/bundle/test/quickstart.test.ts
```
