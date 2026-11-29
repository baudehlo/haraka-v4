import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServiceRef } from '@haraka/core'
import { createInProcessNotifier, createMemoryBlobStore, createMemoryDriver, storeServiceRef } from '@haraka/store'
import { createServer } from '../src/create-server.ts'
import type { Server } from '../src/server.ts'
import { Client, recordSink } from './support.ts'

const work = path.join(import.meta.dirname, '..', '..', '..', '.work')

const ECHO = `
import { createServiceRef } from '@haraka/core'
export const echoRef = createServiceRef('test.echo')
let healthy = true
export const service = (ctx) => ({
  name: 'echo',
  tcp: [
    {
      listener: 'echo',
      handler: {
        createEngine: () => ({
          buffered: 0,
          push: (bytes) => [{ type: 'write', bytes }],
          submit: () => [],
          transport: () => [],
        }),
        onEvent: () => undefined,
      },
    },
  ],
  http: [
    { prefix: '/echo', auth: 'none', handle: async (req) => new Response('echo ' + new URL(req.url).pathname + ' ' + ctx.me) },
    { prefix: '/echo/boom', auth: 'none', handle: async () => { throw new Error('mount failed') } },
    { prefix: '/echo/health', auth: 'none', handle: async () => { healthy = !healthy; return new Response(String(healthy)) } },
    { prefix: '/user', auth: 'user', handle: async (req) => new Response(await req.text()) },
  ],
  provides: [{ ref: echoRef, impl: { hello: () => 'hi' } }],
  start: async () => undefined,
  drain: async () => undefined,
  health: () => [{ name: 'echo', ok: healthy }],
})
`

describe('service composition from config/services, daemon config dir', () => {
  let root: string
  let server: Server
  let http: number
  const sink = recordSink()
  before(async () => {
    fs.mkdirSync(work, { recursive: true })
    root = fs.mkdtempSync(path.join(work, 'compose-'))
    fs.mkdirSync(path.join(root, 'config'))
    fs.writeFileSync(path.join(root, 'echo.ts'), ECHO)
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"compose-test","type":"module"}')
    fs.writeFileSync(path.join(root, 'config', 'services'), `smtp\n${path.join(root, 'echo.ts')}\n`)
    fs.writeFileSync(path.join(root, 'config', 'me'), 'compose.test\n')
    fs.writeFileSync(path.join(root, 'config', 'echo.ini'), '[listener:echo]\nhost=127.0.0.1\nport=0\n')
    fs.writeFileSync(path.join(root, 'config', 'http.ini'), '[main]\nport=0\n')
    fs.writeFileSync(path.join(root, 'config', 'log.ini'), '[main]\nlevel=warn\nformat=json\n')
    fs.writeFileSync(path.join(root, 'config', 'tls.ini'), '[main]\nkey=missing.pem\ncert=missing.pem\n')
    fs.writeFileSync(path.join(root, 'config', 'smtp.ini'), '[listener:mx]\nhost=127.0.0.1\nport=0\ntls=starttls\n')
    server = await createServer({ config: { dir: path.join(root, 'config') }, log: { sinks: [sink] } })
    await server.listen()
    http = (server as unknown as { http: { port: number } }).http.port
  })
  after(async () => {
    await server.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('mounts TCP and HTTP from the service, longest prefix first, with health in readyz', async () => {
    const echo = server.listeners.find((l) => l.name === 'echo')
    assert.ok(echo)
    const sock = net.connect(echo.port, '127.0.0.1')
    const got = await new Promise<string>((resolve) => {
      sock.once('data', (d) => resolve(d.toString()))
      sock.write('ping')
    })
    sock.destroy()
    assert.equal(got, 'ping', sink.text())
    assert.equal(await (await fetch(`http://127.0.0.1:${http}/echo/x`)).text(), 'echo /echo/x compose.test')
    assert.equal((await fetch(`http://127.0.0.1:${http}/echo/boom`)).status, 500)
    assert.equal(
      await (await fetch(`http://127.0.0.1:${http}/user`, { method: 'POST', body: 'payload' })).text(),
      'payload',
    )
    assert.equal((await fetch(`http://127.0.0.1:${http}/api/v1/readyz`)).status, 200)
    await fetch(`http://127.0.0.1:${http}/echo/health`)
    const down = await fetch(`http://127.0.0.1:${http}/api/v1/readyz`)
    assert.equal(down.status, 503)
    await fetch(`http://127.0.0.1:${http}/echo/health`)
    assert.equal(server.health().ready, true)
    assert.ok((await server.reload()).length >= 0)
    const c = await Client.connect(server.listeners.find((l) => l.name === 'mx')?.port as number)
    await c.read()
    assert.doesNotMatch(await c.send('EHLO x'), /STARTTLS/)
    c.close()
  })
})

describe('createServer failures and library-mode stores', () => {
  it('refuses a module without a factory, a mount without a listener section, implicit TLS without a cert', async () => {
    fs.mkdirSync(work, { recursive: true })
    const bad = path.join(work, `bad-${process.pid}.ts`)
    fs.writeFileSync(bad, 'export const nothing = 1\n')
    const nolisten = path.join(work, `nolisten-${process.pid}.ts`)
    fs.writeFileSync(nolisten, "export default () => ({ name: 'nolisten', tcp: [{ listener: 'x', handler: {} }] })\n")
    const log = { sinks: [recordSink()] }
    await assert.rejects(
      createServer({ config: { services: ['smtp', bad], smtp: { 'listener:a': { port: 0 } } }, log }),
      /exports no service factory/,
    )
    const s = await createServer({ config: { services: [nolisten], http: { main: { enabled: false } } }, log })
    await assert.rejects(s.listen(), /nolisten\.ini has no \[listener:x\]/)
    await s.close()
    await assert.rejects(
      createServer({ config: { smtp: { 'listener:a': { port: 0, tls: 'implicit' } } }, log }),
      /implicit TLS needs/,
    )
    fs.rmSync(bad)
    fs.rmSync(nolisten)
  })

  it('builds the store service from injected drivers; drain stops accepting', async () => {
    const custom = createServiceRef<string>('test.custom')
    const s = await createServer({
      config: {
        smtp: { 'listener:mx': { host: '127.0.0.1', port: 0, tls: 'none' } },
        http: { main: { enabled: false } },
      },
      store: {
        mailStore: createMemoryDriver(),
        blobs: createMemoryBlobStore(),
        notifier: createInProcessNotifier(),
        search: null as never,
      },
      services: [{ ref: custom, impl: 'x' }],
      log: { sinks: [recordSink()] },
    })
    const [mx] = await s.listen()
    assert.ok(mx)
    assert.equal(s.health().ready, true)
    assert.equal(await s.explain('none' as never), null)
    await s.drain(100)
    await s.drain(100)
    assert.equal(s.health().ready, false)
    await assert.rejects(Client.connect(mx.info.port))
    await s.close()
    await s.close()
    assert.equal(s.health().live, false)
    void storeServiceRef
  })
})
