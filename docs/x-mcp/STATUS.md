# x-mcp status

## Done

- `@haraka/mcp`: Streamable HTTP at `/mcp`, dual-era (2026-07-28 stateless + 2025-11-25/06-18/03-26 `initialize`),
  RFC 9728 metadata, 401/403 challenges with scopes, Origin check, per-token rate limit, audit line per call.
- User tools over `JmapServer.call`: mail (search, get, thread, mailboxes, draft, update, trash, send with MRTR
  confirmation), calendar (calendars, events expanded, free/busy, create/update/delete), contacts (search, create,
  update), Sieve filters (get, update with validation; a script that sends mail needs `mail:send`, DECISIONS M25).
- `@haraka/auth`: OAuth 2.1 authorization server (code + PKCE S256, refresh rotation, RFC 8414, 9207, 7591, 7009,
  client ID metadata documents, consent page, grants API for users and operators).
- `@haraka/jmap`: `JmapServer.call`, `jmapServerRef`.
- Operator tools (admin scope, operator role) over the admin API: queue stats/list/inspect/retry/discard, health and
  key metrics, DNS doctor, account list/create/disable, app-password reset, delivery results. In process via
  `httpDispatchRef` (new in `haraka`); `haraka mcp` serves them over stdio.
- Quickstart and examples/suite enable MCP; admin-ui shows "Connected apps" on My account and (operators) on each
  account, with Disconnect.
- Docs: [DESIGN.md](DESIGN.md), [DECISIONS.md](DECISIONS.md), [THREATS.md](THREATS.md), [requests.md](requests.md), packages/protocols/mcp/README.md,
  docs/guide/ai-assistants.md.

## Numbers

- mcp tests: 55 (5 for the Sieve send check, M25; plus 4 in `packages/protocols/sieve/test/sending.test.ts`) (protocol, tools, service, SDK end-to-end over `createServer`, operator tools, stdio); coverage
  lines 99.8 %, branches 96.6 %, functions 98.5 %.
- The consent flow was checked once in Chromium (Playwright): sign-in script, Secure cookie on http://127.0.0.1,
  consent, 303 to the client with `code`, `state`, `iss`. It found two bugs, now fixed and tested: `Referrer-Policy:
  no-referrer` made the form POST carry `Origin: null`; CSS showed the hidden TOTP field.
- auth OAuth tests: 10; auth package branches 97 %.

## Gaps / next

- Webmail "Connected apps" settings: d8-webcal builds it on the grants API.
- No admin-ui Playwright spec for Connected apps (the API clients are tested against the real server).
- `delivery_results` cannot look up by Message-ID (DECISIONS M22).
- No resources, prompts or `subscriptions/listen`; legacy clients get no send confirmation (DECISIONS M3).

## When d4-dav D6 (scheduling) lands

- `calendar_create_event` and `calendar_update_event` send no `participants` and never pass `sendSchedulingMessages`
  (JMAP's default is false), so today no iTIP/iMIP mail leaves through calendar tools.
- Re-check after D6: (1) if D6 makes CalendarEvent/set send iMIP REPLY or CANCEL on its own for events with
  participants (an invitation the user received), then `calendar_update_event`/`calendar_delete_event` would send mail
  under `calendar:write`: either pass `sendSchedulingMessages: false` explicitly or require `mail:send` for such
  events. (2) Adding a `participants` argument to `calendar_create_event` sends invitations: put it behind
  `mail:send` and the same elicitation confirmation as `mail_send`. (3) `calendar_list_events` should then show the
  user's participation status (`participants[me].participationStatus`). Tests: `packages/protocols/mcp/test/pim.test.ts`.

## Re-run

```sh
node --test 'packages/protocols/mcp/test/**/*.test.ts' packages/protocols/sieve/test/sending.test.ts
node --test packages/services/auth/test/oauth.test.ts packages/protocols/jmap/test/call.test.ts packages/services/admin-ui/test/clients.test.ts
node --test packages/kernel/bundle/test/quickstart.test.ts
```
