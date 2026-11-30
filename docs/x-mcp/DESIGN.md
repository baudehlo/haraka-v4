# @haraka/mcp design (x-mcp)

Decision N17: Haraka ships an MCP server. This page is the plan; decisions with alternatives are in
[DECISIONS.md](DECISIONS.md).

## Protocol (fetched from modelcontextprotocol.io, 2026-11-30)

- Current revision **2026-07-28** (stateless): no `initialize`, no `Mcp-Session-Id`; every request carries
  `_meta["io.modelcontextprotocol/protocolVersion"|"clientCapabilities"|"clientInfo"]`; `server/discover` is
  required; results carry `resultType`; list results carry `ttlMs` + `cacheScope`; server-to-client requests
  (elicitation) use Multi Round-Trip Requests: `resultType: "input_required"` with `inputRequests` and an
  integrity-protected `requestState`, and the client retries with `inputResponses`.
- Streamable HTTP 2026-07-28: POST only (GET/DELETE → 405), `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` headers
  must match the body (`-32020` HeaderMismatch), unsupported version `-32022` with `supported`, unknown method → 404
  + `-32601`, Origin validated (403).
- Legacy revisions 2025-11-25 / 2025-06-18 / 2025-03-26 (the official TypeScript SDK 1.32 and today's Claude
  Desktop/Code) open with `initialize`. Haraka is **dual-era**: it answers `initialize` with the negotiated version
  and serves legacy requests statelessly (no session id is minted; sessions are optional in those revisions).
- Authorization: the MCP endpoint is an OAuth 2.1 resource server. 401 carries
  `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp", scope="…"`; RFC 9728
  metadata at that path (and the root); 403 `insufficient_scope` names the scopes a tool needs (step-up). Tokens are
  audience-bound (RFC 8707 `resource` on authorize and token requests).
- Authorization server (in `@haraka/auth`): RFC 8414 metadata at `/.well-known/oauth-authorization-server`, code flow
  with PKCE S256 only, RFC 9207 `iss` in the redirect, refresh tokens with rotation, RFC 7009 revocation, client ID
  metadata documents (`client_id_metadata_document_supported`, HTTPS fetch with SSRF limits), and RFC 7591 dynamic
  registration (deprecated in 2026-07-28 but still what most clients use). Consent page at `/oauth/authorize`; sign-in
  is the existing `/auth/login` session (passwords, TOTP, passkeys, throttling).
- stdio (`haraka mcp`): newline-delimited JSON-RPC, no OAuth (the spec says stdio takes credentials from the
  environment); operator tools only, calling the admin API with the `http.ini` admin token.

## SDK or own implementation

`@modelcontextprotocol/sdk` 1.32.2 is MIT (its whole tree passes the licence gate) but speaks only up to 2025-11-25,
pulls in express, hono, ajv and zod, and wants node `req/res`. The server side is small (JSON-RPC routing, header
checks, a tool table), so Haraka implements it on WHATWG Request/Response; the SDK is a **devDependency** used as the
reference client in protocol tests.

## Architecture

- `@haraka/mcp` exports `mcpService` (ServiceFactory). Mounts `/mcp` and `/.well-known/oauth-protected-resource`
  (`auth: none`; the mount checks bearer tokens itself), and `/api/v1/me/mcp` would duplicate auth — grants are listed
  and revoked through auth's API instead.
- User tools call `JmapServer.call(principal, request)` (new, `jmapServerRef` provided by the JMAP service): one data
  path, so JMAP's access checks, quotas, state and push apply.
- Operator tools call the admin HTTP API through an `AdminClient` (a fetch): in process, the server's own mounts with a
  short-lived operator session token; over stdio, `http://host:port/api/v1` with the admin token. Same checks as the
  admin UI.
- Every `tools/call` logs one audit line through the server logger with a `mcp-<hex>` conn id: account, client,
  tool, scope, outcome, ms.

## Tools and scopes

`x:write` implies `x:read`. `admin` is granted only to principals with the operator role.

| Scope | Tools | Annotations |
|---|---|---|
| mail:read | `mail_search`, `mail_get_email`, `mail_get_thread`, `mail_list_mailboxes` | readOnly |
| mail:write | `mail_save_draft`, `mail_update` (move, archive, keywords), `mail_trash` | not readOnly; `mail_trash` destructive |
| mail:send | `mail_send` (a saved draft, or new content; confirms recipients and subject by elicitation when the client supports it) | openWorld, not idempotent |
| calendar:read | `calendar_list_calendars`, `calendar_list_events` (expanded in a range), `calendar_free_busy` | readOnly |
| calendar:write | `calendar_create_event`, `calendar_update_event`, `calendar_delete_event` | delete destructive |
| contacts:read | `contacts_search` | readOnly |
| contacts:write | `contacts_create`, `contacts_update` | |
| filters:write | `filters_get`, `filters_update` (Sieve, validated before activation; scripts that send mail need `mail:send` too, M25) | update destructive |
| admin | `queue_stats`, `queue_list`, `queue_inspect`, `queue_retry`, `queue_discard`, `server_health`, `dns_doctor`, `account_list`, `account_create`, `account_disable`, `account_app_password`, `delivery_results` | discard/disable destructive |

Mail content returned by any tool sits in `structuredContent` under `untrusted` (with `"trust": "untrusted-email-content"`),
and the text content wraps it in a marked block. No tool both reads mail content and sends.

## Safety limits (mcp.ini)

`[main] enabled`, `public_url`, `scopes` (allowed), `[limits] calls_per_minute` (per token), `max_results`,
`max_body_chars`, `[send] confirm` (elicit when possible). Quickstart and the suite enable MCP; plain installs leave it
off.
