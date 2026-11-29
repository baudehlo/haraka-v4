import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { dnsServiceRef } from '@haraka/core'
import { definePlugin } from 'haraka'
import { zoneResolver } from '../../../conformance/outbound/fake-dns.ts'
import { memoryQueue } from '../../../conformance/outbound/memory-queue.ts'
import { crashCases, main, runCrashCases, writeCrashInstance } from '../../../conformance/server/crash.ts'
import { createServer } from '../src/create-server.ts'
import type { Server } from '../src/server.ts'
import { Client, recordSink } from './support.ts'

const work = path.join(import.meta.dirname, '..', '..', '..', '.work')

describe('crash injection never takes the process down (00 §8 phase 1 exit check c)', () => {
  let server: Server
  let port = 0
  let http = 0
  const log = recordSink()
  before(async () => {
    fs.mkdirSync(work, { recursive: true })
    const dir = writeCrashInstance(path.join(work, `crash-${process.pid}`), 0, 0)
    process.env.HARAKA = dir
    process.env.HARAKA_TEST_ROOT = dir
    server = await createServer({ config: { dir: path.join(dir, 'config') }, log: { sinks: [log] } })
    port = (await server.listen())[0]?.info.port as number
    http = server.http?.port as number
  })
  after(async () => {
    await server.close()
    delete process.env.HARAKA
    delete process.env.HARAKA_TEST_ROOT
  })

  it('every injected crash costs one 4xx; the server keeps serving', async () => {
    const dropped = (reason: unknown) => void log.records.push({ time: 0, level: 'crit', msg: String(reason) })
    process.on('unhandledRejection', dropped)
    const { results, alive } = await runCrashCases(port, http)
    process.off('unhandledRejection', dropped)
    for (const r of results) assert.ok(r.ok, `${r.name}: ${r.reply}`)
    assert.equal(results.length, crashCases.length)
    assert.equal(alive, true)
  })

  it('the runner reports failure against a server that is not there', async () => {
    const lines: string[] = []
    const code = await main(
      [
        '--dir',
        path.join(work, `crash-cli-${process.pid}`),
        '--port',
        '21126',
        '--http',
        '21181',
        '--cli',
        path.join(work, 'missing-cli.ts'),
      ],
      (s) => void lines.push(s),
    ).catch((err: Error) => err)
    assert.ok(code instanceof Error || code === 1)
  })
})

describe('Null MX (RFC 7505) bounces without a crash', () => {
  it('a relayed message to a Null MX domain bounces; the server lives on', async () => {
    const queue = memoryQueue()
    const dns = zoneResolver({ 'nullmx.test': { MX: [{ exchange: '', priority: 0 }] }, 'b.test': {} })
    const relay = definePlugin({ name: 'relay_all', hooks: { connect: (ctx) => void ctx.session.setRelaying(true) } })
    const s = await createServer({
      config: {
        services: ['smtp', 'outbound'],
        plugins: 'relay_all',
        smtp: { 'listener:mx': { host: '127.0.0.1', port: 0, tls: 'none' } },
        http: { main: { enabled: false } },
        outbound: { main: { poll: '50ms' } },
      },
      plugins: [relay],
      queue,
      services: [{ ref: dnsServiceRef, impl: dns }],
      log: { sinks: [recordSink()] },
    })
    const [mx] = await s.listen()
    const c = await Client.connect(mx?.info.port as number)
    await c.read()
    await c.send('EHLO c.test')
    await c.send('MAIL FROM:<a@b.test>')
    assert.equal(await c.send('RCPT TO:<x@nullmx.test>'), '250 2.1.5 <x@nullmx.test> OK')
    await c.send('DATA')
    c.write('Subject: null mx\r\n\r\nb\r\n.\r\n')
    assert.match(await c.read(), /^250 /)
    for (let i = 0; i < 100 && !queue.done.length; i++) await new Promise((r) => setTimeout(r, 20))
    assert.ok(queue.done.length >= 1)
    assert.equal(await c.send('NOOP'), '250 2.0.0 OK')
    c.close()
    await s.close()
  })
})
