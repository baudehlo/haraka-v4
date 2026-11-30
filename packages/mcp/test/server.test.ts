import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { textSink } from '@haraka/core'
import { createServer, type Server } from 'haraka'
import { parseLogLine } from '../../../tools/log-ids/index.ts'
import { memoryQueue } from './support.ts'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-mcp-e2e-'))
const lines: string[] = []
const queue = memoryQueue()
let server: Server
let base: string

/** An MCP client's OAuth state, with the browser step done by `authorize`. */
class Provider implements OAuthClientProvider {
  info: unknown
  saved: { access_token: string } | undefined
  verifier = ''
  authUrl: URL | null = null
  readonly redirectUrl = 'http://127.0.0.1:33418/callback'
  get clientMetadata() {
    return {
      client_name: 'SDK test client',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }
  }
  clientInformation() {
    return this.info as never
  }
  saveClientInformation(info: unknown) {
    this.info = info
  }
  tokens() {
    return this.saved as never
  }
  saveTokens(tokens: { access_token: string }) {
    this.saved = tokens
  }
  redirectToAuthorization(url: URL) {
    this.authUrl = url
  }
  saveCodeVerifier(v: string) {
    this.verifier = v
  }
  codeVerifier() {
    return this.verifier
  }
}

async function login(username: string, password: string): Promise<string> {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ username, password }),
  })
  assert.equal(r.status, 200)
  return (r.headers.get('set-cookie') ?? '').split(';')[0] as string
}

/** The user's part: open the authorization URL signed in, tick `scopes`, allow; returns the code. */
async function authorize(url: URL, cookie: string, scopes: string[]): Promise<string> {
  const page = await (await fetch(url, { headers: { cookie } })).text()
  const field = (name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(page)?.[1] as string
  assert.ok(field('pending'), page)
  const body = new URLSearchParams({ pending: field('pending'), csrf: field('csrf'), decision: 'allow' })
  for (const s of scopes) body.append('scope', s)
  const r = await fetch(`${base}/oauth/authorize`, {
    method: 'POST',
    headers: { cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body,
    redirect: 'manual',
  })
  const location = new URL(r.headers.get('location') as string)
  assert.equal(location.searchParams.get('iss'), base)
  return location.searchParams.get('code') as string
}

/**
 * Connects the SDK client, running the OAuth flow on the first 401. `request` replaces the scopes the client asks
 * for (the SDK asks for the challenge's default scopes; mail:send needs asking).
 */
async function connect(provider: Provider, cookie: string, scopes: string[], request?: string[]): Promise<Client> {
  const url = new URL(`${base}/mcp`)
  const client = new Client({ name: 'sdk-test', version: '1.0.0' })
  const first = new StreamableHTTPClientTransport(url, { authProvider: provider })
  await assert.rejects(client.connect(first), /Unauthorized/)
  assert.ok(provider.authUrl)
  if (request) provider.authUrl.searchParams.set('scope', request.join(' '))
  await first.finishAuth(await authorize(provider.authUrl, cookie, scopes))
  const connected = new Client({ name: 'sdk-test', version: '1.0.0' })
  await connected.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }))
  return connected
}

const MODERN = '2026-07-28'
const meta = (caps: Record<string, unknown> = {}) => ({
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientInfo': { name: 'raw', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': caps,
})
let rid = 1
/** A 2026-07-28 request with the mirrored headers. */
async function modern(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': MODERN,
      'mcp-method': method,
      ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: rid++, method, params: { _meta: meta(), ...params } }),
  })
  // biome-ignore lint/suspicious/noExplicitAny: tests walk JSON-RPC results freely
  return { status: res.status, headers: res.headers, body: (await res.json()) as any }
}

before(async () => {
  const accounts = path.join(tmp, 'accounts.json')
  fs.writeFileSync(
    accounts,
    JSON.stringify({ accounts: [{ login: 'alice@example.test', password: 'alice-password' }] }),
  )
  server = await createServer({
    config: {
      services: ['store', '@haraka/auth', '@haraka/jmap', '@haraka/mcp'],
      me: 'mail.example.test',
      http: { main: { host: '127.0.0.1', port: 0 } },
      store: { main: { driver: 'memory', blob: 'memory', search: 'none' } },
      auth: {
        main: { scrypt_cost: 10, scram_iterations: 4096 },
        directory: { path: path.join(tmp, 'directory.sqlite') },
        bootstrap: { accounts, operator: 'root@example.test', password: 'root-password-1' },
      },
      jmap: { main: { allow_insecure: true } },
      mcp: { main: { enabled: true } },
    },
    log: { sinks: [textSink((l) => lines.push(l))] },
    queue,
  })
  await server.listen()
  base = `http://127.0.0.1:${server.http?.port}`
})
after(async () => {
  await server?.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('MCP over Streamable HTTP with OAuth (official SDK client)', () => {
  let alice: string
  const provider = new Provider()
  let client: Client

  before(async () => {
    alice = await login('alice@example.test', 'alice-password')
  })
  after(() => client?.close())

  it('answers 401 with RFC 9728 discovery, and serves the metadata', async () => {
    const r = await fetch(`${base}/mcp`, { method: 'POST', body: '{}' })
    assert.equal(r.status, 401)
    const challenge = r.headers.get('www-authenticate') ?? ''
    assert.match(challenge, new RegExp(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`))
    assert.match(challenge, /scope="mail:read mail:write calendar:read contacts:read"/)
    const prm = (await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()) as Record<
      string,
      unknown
    >
    assert.equal(prm.resource, `${base}/mcp`)
    assert.deepEqual(prm.authorization_servers, [base])
    const asm = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as Record<
      string,
      unknown
    >
    assert.ok((asm.scopes_supported as string[]).includes('mail:send'))
    const bad = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer hka_nope' } })
    assert.match(bad.headers.get('www-authenticate') ?? '', /error="invalid_token"/)
  })

  it('runs the OAuth code flow with PKCE, then lists only the granted tools', async () => {
    client = await connect(provider, alice, ['mail:read', 'mail:write'])
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    assert.deepEqual(names, [...names].sort())
    assert.ok(names.includes('mail_search') && names.includes('mail_save_draft'))
    assert.ok(!names.includes('mail_send') && !names.includes('calendar_list_events') && !names.includes('queue_stats'))
    const search = tools.find((t) => t.name === 'mail_search')
    assert.equal(search?.annotations?.readOnlyHint, true)
    const trash = tools.find((t) => t.name === 'mail_trash')
    assert.equal(trash?.annotations?.destructiveHint, true)
  })

  it('calls tools through JMAP and writes an audit line per call', async () => {
    const r = (await client.callTool({ name: 'mail_list_mailboxes', arguments: {} })) as unknown as {
      structuredContent: { mailboxes: { role: string }[] }
    }
    assert.ok(r.structuredContent.mailboxes.some((m) => m.role === 'inbox'))
    const draft = (await client.callTool({
      name: 'mail_save_draft',
      arguments: { to: ['bob@example.net'], subject: 'From the assistant', body: 'Draft only' },
    })) as unknown as { structuredContent: { draftId: string }; isError: boolean }
    assert.equal(draft.isError, false)
    const audit = lines.filter((l) => l.includes('mcp call tool='))
    assert.ok(
      audit.some((l) =>
        /\[mcp-[0-9a-f]{12}\].*tool=mail_list_mailboxes scope=mail:read account=alice@example.test client="SDK test client" outcome=ok/.test(
          l,
        ),
      ),
      audit.join('\n'),
    )
    assert.ok(audit.some((l) => l.includes('tool=mail_save_draft scope=mail:write') && l.includes('outcome=ok')))
  })

  it('refuses mail_send without mail:send (403 insufficient_scope)', async () => {
    const token = provider.saved?.access_token as string
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'mail_send', arguments: { to: ['x@y.z'], body: 'b' } },
      }),
    })
    assert.equal(r.status, 403)
    const challenge = r.headers.get('www-authenticate') ?? ''
    assert.match(challenge, /error="insufficient_scope"/)
    assert.match(challenge, /scope="mail:send"/)
    assert.ok(lines.some((l) => l.includes('tool=mail_send') && /outcome=refused ms=\d+ reason=scope/.test(l)))
  })

  it('serves 2026-07-28 requests statelessly: discover, list, header checks', async () => {
    const token = provider.saved?.access_token as string
    const d = await modern(token, 'server/discover')
    assert.equal(d.status, 200)
    assert.equal(d.body.result.resultType, 'complete')
    assert.ok(d.body.result.supportedVersions.includes(MODERN))
    assert.equal(d.body.result._meta['io.modelcontextprotocol/serverInfo'].name, 'haraka')
    const list = await modern(token, 'tools/list')
    assert.equal(list.body.result.cacheScope, 'private')
    assert.ok(list.body.result.ttlMs > 0)
    const mismatch = await modern(token, 'tools/list', {}, { 'mcp-method': 'tools/call' })
    assert.equal(mismatch.status, 400)
    assert.equal(mismatch.body.error.code, -32020)
    const noName = await modern(token, 'tools/call', { name: 'mail_search', arguments: {} }, { 'mcp-name': 'other' })
    assert.equal(noName.body.error.code, -32020)
    const unknown = await modern(token, 'resources/list')
    assert.equal(unknown.status, 404)
    assert.equal(unknown.body.error.code, -32601)
    const version = await modern(
      token,
      'tools/list',
      { _meta: { ...meta(), 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } },
      { 'mcp-protocol-version': '1900-01-01' },
    )
    assert.equal(version.status, 400)
    assert.equal(version.body.error.code, -32022)
    assert.ok(version.body.error.data.supported.includes(MODERN))
    const get = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${token}` } })
    assert.equal(get.status, 405)
    const evil = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', authorization: `Bearer ${token}` },
    })
    assert.equal(evil.status, 403)
    const note = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    })
    assert.equal(note.status, 202)
  })

  it('confirms recipients by elicitation (MRTR) before sending, once', async () => {
    const sender = new Provider()
    const c = await connect(sender, alice, ['mail:read', 'mail:send'], ['mail:read', 'mail:send'])
    await c.close()
    const token = sender.saved?.access_token as string
    const args = { to: ['bob@example.net'], subject: 'Confirmed', body: 'Hello' }
    const params = { name: 'mail_send', arguments: args, _meta: meta({ elicitation: {} }) }
    const first = await modern(token, 'tools/call', params)
    assert.ok(first.body.result, JSON.stringify(first.body))
    assert.equal(first.body.result.resultType, 'input_required')
    const ask = first.body.result.inputRequests.confirm
    assert.equal(ask.method, 'elicitation/create')
    assert.match(ask.params.message, /bob@example\.net[\s\S]*Subject: Confirmed/)
    const declined = await modern(token, 'tools/call', {
      ...params,
      requestState: first.body.result.requestState,
      inputResponses: { confirm: { action: 'decline' } },
    })
    assert.equal(declined.body.result.isError, true)
    const again = await modern(token, 'tools/call', params)
    const accept = {
      ...params,
      requestState: again.body.result.requestState,
      inputResponses: { confirm: { action: 'accept', content: { send: true } } },
    }
    const sent = await modern(token, 'tools/call', accept)
    assert.equal(sent.body.result.isError, false, JSON.stringify(sent.body))
    assert.deepEqual(sent.body.result.structuredContent.recipients, ['bob@example.net'])
    assert.equal(queue.items.length, 1)
    assert.match(JSON.stringify(queue.items[0]?.req.rcpts), /bob@example\.net/)
    const replay = await modern(token, 'tools/call', accept)
    assert.equal(replay.body.error.code, -32602)
    const otherArgs = await modern(token, 'tools/call', { ...accept, arguments: { ...args, to: ['eve@example.net'] } })
    assert.equal(otherArgs.body.error.code, -32602)
  })

  it('tags every line with a connection id or a scope marker (00 §3.2.14)', () => {
    for (const line of lines) {
      const parsed = parseLogLine(line)
      assert.ok(parsed.ids || parsed.scope, line)
      if (line.includes('mcp call tool=')) assert.match(parsed.ids?.conn ?? '', /^mcp-[0-9a-f]{12}$/)
    }
  })
})
