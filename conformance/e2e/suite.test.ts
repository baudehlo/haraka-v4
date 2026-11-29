import assert from 'node:assert/strict'
import fs from 'node:fs'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import { after, before, describe, test } from 'node:test'
import { quickstart } from '@haraka/bundle'
import { dnsServiceRef } from '@haraka/core'
import { selfSignedCertificate } from '@haraka/onboard'
import { createServer, type Server } from 'haraka'
import { zoneResolver } from '../outbound/fake-dns.ts'

// The whole suite through real protocols: `haraka quickstart` writes an install into a temp dir, the server boots
// from it, and every check is a client talking to a listener. Run: node --test conformance/e2e/suite.test.ts
const DOMAIN = 'example.test'
const HOST = `mail.${DOMAIN}`
const ADMIN = { user: `admin@${DOMAIN}`, pass: 'admin-password-1' }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-e2e-'))
const root = path.join(tmp, 'install')
let server: Server
let ca: string

const port = (name: string) => {
  const l = server.listeners.find((x) => x.name === name)
  assert.ok(l, `listener ${name}`)
  return l.port
}

before(async () => {
  await quickstart(
    { domain: DOMAIN, dir: root, ports: 'ephemeral', ipv4: ['127.0.0.1'], password: ADMIN.pass },
    { certificate: (names) => selfSignedCertificate(names), dns: null, out: () => {} },
  )
  ca = fs.readFileSync(path.join(root, 'config', 'tls_cert.pem'), 'utf8')
  server = await createServer({
    config: { dir: path.join(root, 'config') },
    log: { sinks: [{ format: 'json', write: () => {} }] },
    services: [{ ref: dnsServiceRef, impl: zoneResolver({}) }],
  })
  await server.listen()
})
after(async () => {
  await server?.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

/** A line client for SMTP and IMAP: plain or implicit TLS, with an in-place STARTTLS upgrade. */
class LineClient {
  private buf = ''
  private closed = false
  private socket: net.Socket
  private constructor(socket: net.Socket) {
    this.socket = socket
    this.listen()
  }

  static async connect(p: number, implicitTls = false): Promise<LineClient> {
    const socket = implicitTls
      ? tls.connect({ host: '127.0.0.1', port: p, ca, servername: HOST })
      : net.connect({ host: '127.0.0.1', port: p })
    await new Promise<void>((resolve, reject) => {
      socket.once(implicitTls ? 'secureConnect' : 'connect', () => resolve())
      socket.once('error', reject)
    })
    return new LineClient(socket)
  }

  private listen() {
    this.socket.setEncoding('utf8')
    this.socket.on('data', (d: string) => {
      this.buf += d
    })
    this.socket.on('close', () => {
      this.closed = true
    })
    this.socket.on('error', () => {})
  }

  send(line: string) {
    this.socket.write(`${line}\r\n`)
  }

  async until(re: RegExp, ms = 15_000): Promise<string> {
    const end = Date.now() + ms
    for (;;) {
      const m = re.exec(this.buf)
      if (m) {
        const text = this.buf.slice(0, m.index + m[0].length)
        this.buf = this.buf.slice(m.index + m[0].length)
        return text
      }
      if (this.closed || Date.now() > end) throw new Error(`waiting for ${re}; got ${JSON.stringify(this.buf)}`)
      await new Promise((r) => setTimeout(r, 10))
    }
  }

  async smtp(line: string | null): Promise<string> {
    if (line !== null) this.send(line)
    return this.until(/^\d{3} .*\r\n/m)
  }

  async imap(tag: string, command: string): Promise<string> {
    this.send(`${tag} ${command}`)
    return this.until(new RegExp(`^${tag} (OK|NO|BAD)[^\\r]*\\r\\n`, 'm'))
  }

  async starttls(): Promise<void> {
    this.socket.removeAllListeners('data')
    const secure = tls.connect({ socket: this.socket, ca, servername: HOST })
    await new Promise<void>((resolve, reject) => {
      secure.once('secureConnect', () => resolve())
      secure.once('error', reject)
    })
    this.socket = secure
    this.buf = ''
    this.listen()
  }

  close() {
    this.socket.destroy()
  }
}

function request(
  method: string,
  p: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port: server.http?.port,
        method,
        path: p,
        ca,
        servername: HOST,
        headers: { host: HOST, ...headers },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => {
          text += c
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

const basic = `Basic ${Buffer.from(`${ADMIN.user}:${ADMIN.pass}`).toString('base64')}`

async function eventually<T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await fn().catch(() => null)
    if (v !== null && v !== undefined && v !== false) return v
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`timed out: ${what}`)
}

async function submit(subject: string): Promise<void> {
  const c = await LineClient.connect(port('submission'))
  assert.match(await c.smtp(null), /^220 /m)
  const ehlo = await c.smtp('EHLO client.test')
  assert.match(ehlo, /STARTTLS/)
  assert.match(await c.smtp('STARTTLS'), /^220 /m)
  await c.starttls()
  assert.match(await c.smtp('EHLO client.test'), /AUTH .*PLAIN/)
  assert.match(await c.smtp(`AUTH PLAIN ${Buffer.from(`\0${ADMIN.user}\0${ADMIN.pass}`).toString('base64')}`), /^235 /m)
  await c.smtp(`MAIL FROM:<${ADMIN.user}>`)
  assert.match(await c.smtp(`RCPT TO:<postmaster@${DOMAIN}>`), /^250 /m)
  assert.match(await c.smtp('DATA'), /^354 /m)
  c.send(`From: ${ADMIN.user}\r\nTo: postmaster@${DOMAIN}\r\nSubject: ${subject}\r\n\r\nhello from the e2e suite\r\n.`)
  assert.match(await c.smtp(null), /^250 /m)
  await c.smtp('QUIT')
  c.close()
}

describe('the quickstart install, end to end', () => {
  test('submission without AUTH is refused', async () => {
    const c = await LineClient.connect(port('submission'))
    await c.smtp(null)
    await c.smtp('EHLO client.test')
    assert.match(await c.smtp(`MAIL FROM:<${ADMIN.user}>`), /^5\d\d /m)
    c.close()
  })

  test('SMTP submission (STARTTLS + AUTH PLAIN) → local delivery → IMAP SEARCH BODY and IDLE', async () => {
    const imap = await LineClient.connect(port('imaps'), true)
    await imap.until(/^\* OK.*\r\n/m)
    assert.match(await imap.imap('a', `LOGIN ${ADMIN.user} ${ADMIN.pass}`), /^a OK/m)
    assert.match(await imap.imap('b', 'SELECT INBOX'), /^b OK/m)
    imap.send('i IDLE')
    await imap.until(/^\+ .*\r\n/m)
    await submit('e2e first message')
    await imap.until(/^\* \d+ EXISTS\r\n/m)
    imap.send('DONE')
    await imap.until(/^i OK.*\r\n/m)
    const found = await eventually('SEARCH BODY finds the message', async () => {
      const r = await imap.imap('s', 'SEARCH BODY "e2e suite"')
      return /^\* SEARCH \d/m.test(r)
    })
    assert.ok(found)
    imap.close()
  })

  test('JMAP: Email/query finds the delivered message', async () => {
    const session = await request('GET', '/.well-known/jmap', { authorization: basic })
    assert.equal(session.status, 200, session.body)
    const s = JSON.parse(session.body) as { primaryAccounts: Record<string, string>; apiUrl: string }
    const accountId = s.primaryAccounts['urn:ietf:params:jmap:mail'] as string
    const api = new URL(s.apiUrl, `https://${HOST}`).pathname
    const r = await request(
      'POST',
      api,
      { authorization: basic, 'content-type': 'application/json' },
      JSON.stringify({
        using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
        methodCalls: [['Email/query', { accountId, filter: { subject: 'e2e first message' } }, 'q']],
      }),
    )
    assert.equal(r.status, 200, r.body)
    const ids = (JSON.parse(r.body) as { methodResponses: [string, { ids: string[] }][] }).methodResponses[0]?.[1].ids
    assert.equal(ids?.length, 1)
  })

  test('autoconfig XML names the IMAP and SMTP hosts', async () => {
    const r = await request('GET', `/mail/config-v1.1.xml?emailaddress=${encodeURIComponent(ADMIN.user)}`)
    assert.equal(r.status, 200)
    assert.match(r.body, /<incomingServer type="imap">/)
    assert.match(r.body, /<outgoingServer type="smtp">/)
    assert.match(r.body, new RegExp(`<hostname>${HOST}</hostname>`))
  })

  test('queue inspection over /api/v1', async () => {
    const r = await request('GET', '/api/v1/queue', { authorization: basic })
    assert.equal(r.status, 200, r.body)
  })

  test('mail authentication checks are enabled (inbound Authentication-Results)', () => {
    const plugins = fs.readFileSync(path.join(root, 'config', 'plugins'), 'utf8')
    for (const p of ['spf', 'dkim', 'dmarc', 'auth_results']) assert.match(plugins, new RegExp(`^${p}$`, 'm'), p)
  })

  test('POP3 is offered', () => {
    const services = fs.readFileSync(path.join(root, 'config', 'services'), 'utf8')
    assert.match(services, /^@haraka\/pop3$/m)
  })
})
