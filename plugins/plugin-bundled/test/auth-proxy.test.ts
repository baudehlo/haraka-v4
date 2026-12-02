import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServer, type Server } from 'haraka'
import { type Sink, startSink } from '../../../conformance/outbound/sink.ts'
import { Client, recordSink } from '../../../packages/kernel/haraka/test/support.ts'
import { createLogger, textSink } from '@haraka/core'
import { authBridgeSchema, authProxySchema, parseHost, proxyAuth, proxyDirectory } from '../src/index.ts'

/** auth/auth_proxy and auth/auth_bridge through the real server: SMTP AUTH checked against downstream SMTP peers. */
let root: string
const fixtures = path.join(import.meta.dirname, '..', '..', '..', 'test', 'fixtures', 'tls')
const cfg = () => path.join(root, 'config')
const b64 = (s: string) => Buffer.from(s).toString('base64')
const sinks: Sink[] = []
let dead: number

async function serve(plugin: string, files: Record<string, string>): Promise<{ port: number; server: Server }> {
  fs.writeFileSync(path.join(cfg(), 'plugins'), `${plugin}\n`)
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(cfg(), f), t)
  const server = await createServer({ config: { dir: cfg(), watch: false }, log: { sinks: [recordSink()] } })
  return { port: (await server.listen())[0]?.info.port ?? 0, server }
}

async function login(port: number, user: string, pass: string): Promise<string> {
  const c = await Client.connect(port)
  await c.read()
  await c.send('EHLO client.test')
  await c.send('STARTTLS')
  await c.starttls()
  await c.send('EHLO client.test')
  const r = await c.send(`AUTH PLAIN ${b64(`\0${user}\0${pass}`)}`)
  c.close()
  return r
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-x-parity-authproxy-'))
  fs.mkdirSync(cfg())
  const files: Record<string, string> = {
    me: 'mx.test\n',
    'http.ini': '[main]\nenabled=false\n',
    'tls.ini': `[main]\nkey=${path.join(fixtures, 'key.pem')}\ncert=${path.join(fixtures, 'cert.pem')}\n`,
    'smtp.ini': '[main]\nnodes=0\n[listener:mx]\nhost=127.0.0.1\nport=0\ntls=starttls\n',
  }
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(cfg(), f), t)
  const closed = net.createServer()
  await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r))
  dead = (closed.address() as net.AddressInfo).port
  await new Promise<void>((r) => closed.close(() => r()))
})
after(async () => {
  for (const s of sinks) await s.close()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('auth/auth_proxy', () => {
  it('checks a login against the hosts of its domain, the full user first, then the local part', async () => {
    const full = await startSink({ host: '127.0.0.1', auth: { user: 'alice@example.com', pass: 'pw-a' } })
    const local = await startSink({ host: '127.0.0.1', auth: { user: 'bob', pass: 'pw-b' } })
    sinks.push(full, local)
    const ini = `[domains]\nexample.com = 127.0.0.1:${dead}, 127.0.0.1:${full.port}\nexample.net = 127.0.0.1:${local.port}\n`
    const { port, server } = await serve('auth/auth_proxy', { 'auth_proxy.ini': ini })
    try {
      assert.equal(await login(port, 'alice@example.com', 'pw-a'), '235 2.7.0 Authentication successful')
      assert.equal(await login(port, 'alice@example.com', 'nope'), '535 5.7.8 Authentication failed')
      assert.equal(await login(port, 'bob@example.net', 'pw-b'), '235 2.7.0 Authentication successful')
      assert.equal(await login(port, 'carol@elsewhere.test', 'x'), '535 5.7.8 Authentication failed')
      assert.equal(await login(port, 'nodomain', 'x'), '535 5.7.8 Authentication failed')
    } finally {
      await server.close()
    }
  })
})

describe('auth/auth_bridge', () => {
  it("checks every login against smtp_bridge.ini's host", async () => {
    const bridge = await startSink({ host: '127.0.0.1', auth: { user: 'dave', pass: 'pw-d' } })
    sinks.push(bridge)
    const { port, server } = await serve('auth/auth_bridge', {
      'smtp_bridge.ini': `[main]\nhost=127.0.0.1\nport=${bridge.port}\n`,
    })
    try {
      assert.equal(await login(port, 'dave', 'pw-d'), '235 2.7.0 Authentication successful')
      assert.equal(await login(port, 'dave', 'bad'), '535 5.7.8 Authentication failed')
    } finally {
      await server.close()
    }
  })

  it('reads its ini files and host:port as v3', () => {
    const v = <T>(s: { '~standard': { validate(x: unknown): unknown } }, x: unknown) =>
      (s['~standard'].validate(x) as { value: T }).value
    assert.deepEqual(v(authBridgeSchema, undefined), [])
    assert.deepEqual(v(authBridgeSchema, { main: { host: 'h' } }), ['h:25'])
    assert.deepEqual([...v<Map<string, string[]>>(authProxySchema, undefined)], [])
    assert.deepEqual(v<Map<string, string[]>>(authProxySchema, { domains: { 'A.test': 'a;b c' } }).get('a.test'), [
      'a',
      'b',
      'c',
    ])
    assert.deepEqual(parseHost('[::1]:587'), { host: '::1', port: 587 })
    assert.deepEqual(parseHost('h'), { host: 'h', port: 25 })
    assert.deepEqual(parseHost('a:b:c'), { host: 'a:b:c', port: 25 })
    assert.deepEqual(v<Map<string, string[]>>(authProxySchema, { domains: { x: undefined } }).get('x'), [])
  })

  it('the proxy directory knows logins only; unreachable hosts fail the login', async () => {
    const log = createLogger({ sinks: [textSink(() => undefined)], level: 'emerg' }, { scope: 'boot' })
    const d = proxyDirectory((u) => (u === 'known' ? [`127.0.0.1:${dead}`] : []), log)
    assert.equal((await d.principal('proxy:known' as never))?.name, 'known')
    assert.equal(await d.principal('proxy:other' as never), null)
    assert.deepEqual(await d.resolveAddress('a@b'), { type: 'unknown' })
    assert.equal(await d.domain('b'), null)
    assert.equal(await proxyAuth([`127.0.0.1:${dead}`], 'u', 'p', log), false)
  })
})
