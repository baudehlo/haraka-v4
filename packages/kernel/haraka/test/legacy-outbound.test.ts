// biome-ignore-all lint/suspicious/noExplicitAny: v3 compat objects and plugin params are untyped
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { dnsServiceRef } from '@haraka/core'
import { registry } from '@haraka/legacy'
import { definePlugin } from 'haraka'
import { zoneResolver } from '../../../../conformance/outbound/fake-dns.ts'
import { type MemoryQueue, memoryQueue } from '../../../../conformance/outbound/memory-queue.ts'
import { type Sink, startSink } from '../../../../conformance/outbound/sink.ts'
import { createServer } from '../src/create-server.ts'
import { queueSender } from '../src/legacy/outbound.ts'
import type { Server } from '../src/server.ts'
import { Client, recordSink } from './support.ts'

/** One v3 plugin on every outbound hook, each answering the way hmail.js reads it. */
const OUTBOUND_PLUGIN = `
exports.hook_pre_send_trans_email = function (next, connection) {
  const txn = connection.transaction
  txn.notes.route_port = server.notes.sink_port
  txn.add_header('X-Pre-Send', 'yes')
  next(DENY, 'v3 ignores this')
}
exports.hook_send_email = function (next, hmail) {
  if (hmail.todo.rcpt_to[0].user === 'slow' && !server.notes.delayed) {
    server.notes.delayed = hmail.todo.domain
    return next(DELAY, 1)
  }
  next(OK)
}
exports.hook_get_mx = function (next, hmail, domain) {
  next(OK, '127.0.0.1:' + hmail.todo.notes.route_port)
}
exports.hook_deferred = function (next, hmail, params) {
  server.notes.deferred = [hmail.num_failures, params.err, params.delay > 0]
  next(OK)
}
exports.hook_bounce = function (next, hmail, err) {
  server.notes.bounce = err.bounced_rcpt.map((a) => a.address)
  next(OK)
}
exports.hook_delivered = function (next, hmail, params) {
  server.notes.delivered = (server.notes.delivered || []).concat(params[6].map((a) => a.address))
  server.notes.response = params[2]
  next()
}
`

describe('v3 outbound hooks through the real server and outbound runner', () => {
  let root: string
  let server: Server
  let port: number
  let sink: Sink
  let queue: MemoryQueue
  const notes = registry.server.notes as Record<string, any>
  before(async () => {
    sink = await startSink({
      onRcpt: (to) =>
        to.startsWith('bad')
          ? { code: 550, enhanced: '5.1.1', lines: ['no such user'] }
          : to.startsWith('later')
            ? { code: 451, enhanced: '4.3.0', lines: ['try later'] }
            : undefined,
    })
    notes.sink_port = sink.port
    const work = path.join(import.meta.dirname, '..', '..', '..', '..', '.work')
    fs.mkdirSync(work, { recursive: true })
    root = fs.mkdtempSync(path.join(work, 'outhooks-'))
    fs.mkdirSync(path.join(root, 'config'))
    fs.mkdirSync(path.join(root, 'plugins'))
    fs.writeFileSync(path.join(root, 'plugins', 'old_outbound.js'), OUTBOUND_PLUGIN)
    const config = {
      services: 'smtp\noutbound\n',
      plugins: 'relay_all\nold_outbound\n',
      'smtp.ini': '[main]\nhost_list=local.test\n[listener:mx]\nhost=127.0.0.1\nport=0\ntls=none\n',
      'http.ini': '[main]\nenabled=false\n',
      'outbound.ini': '[main]\npoll=50ms\nlocal_mx_ok=true\n[tls]\nmode=none\n',
    }
    for (const [f, text] of Object.entries(config)) fs.writeFileSync(path.join(root, 'config', f), text)
    process.env.HARAKA = root
    process.env.HARAKA_TEST_ROOT = root
    queue = memoryQueue()
    const relay = definePlugin({ name: 'relay_all', hooks: { connect: (ctx) => void ctx.session.setRelaying(true) } })
    server = await createServer({
      config: { dir: path.join(root, 'config') },
      plugins: [relay],
      queue,
      services: [{ ref: dnsServiceRef, impl: zoneResolver({}) }],
      log: { sinks: [recordSink()] },
    })
    port = (await server.listen())[0]?.info.port as number
  })
  after(async () => {
    await server?.close()
    await sink?.close()
    delete process.env.HARAKA
    delete process.env.HARAKA_TEST_ROOT
    for (const k of Object.keys(notes)) delete notes[k]
    fs.rmSync(root, { recursive: true, force: true })
  })

  async function send(to: readonly string[], subject: string) {
    const c = await Client.connect(port)
    await c.read()
    await c.send('EHLO c.test')
    await c.send('MAIL FROM:<sender@src.test>')
    for (const t of to) assert.match(await c.send(`RCPT TO:<${t}>`), /^250 /)
    await c.send('DATA')
    c.write(`Subject: ${subject}\r\n\r\nbody\r\n.\r\n`)
    assert.match(await c.read(), /^250 /)
    c.close()
  }

  const until = async (ok: () => boolean, what: string) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20))
    assert.ok(ok(), what)
  }

  it('get_mx routes, delivered sees v3 params, bounce OK suppresses the DSN, deferred OK drops the mail', async () => {
    await send(['ok@far.test', 'bad@far.test', 'later@far.test'], 'three')
    await until(() => queue.done.length >= 1, 'the item completes')
    const [msg] = sink.messages
    assert.ok(msg, 'the sink got the message')
    assert.match(msg.body.toString(), /^X-Pre-Send: yes\r\n/m)
    assert.deepEqual(notes.delivered, ['ok@far.test'])
    assert.match(notes.response, /queued/i)
    assert.deepEqual(notes.bounce, ['bad@far.test'])
    assert.deepEqual(notes.deferred?.[0], 1)
    assert.match(notes.deferred?.[1], /try later/)
    // no DSN for the suppressed bounce, no retry for the dropped deferral
    assert.equal((await queue.list({}, { limit: 10 })).items.length, 0)
  })

  it('send_email DELAY holds the attempt, then delivers', async () => {
    await send(['slow@far2.test'], 'slow')
    await until(() => (notes.delivered as string[]).includes('slow@far2.test'), 'delivered after the delay')
    assert.equal(notes.delayed, 'far2.test')
  })
})

describe('outbound.send_trans_email keeps the transaction notes (v3 todo.js)', () => {
  it('the queued item carries them as JSON, so outbound hooks read hmail.todo.notes', async () => {
    const queue = memoryQueue()
    const send = queueSender(queue, { domain: async () => null })
    await send({
      from: 'a@src.test',
      to: ['b@far.test'],
      contents: 'Subject: x\n\nbody\n',
      options: { notes: { queue: { wants: 'lmtp' }, fn: () => 1 } },
    })
    await send({ from: 'a@src.test', to: 'c@far.test', contents: 'Subject: y\n\nbody\n', options: undefined })
    const items = (await queue.list({}, { limit: 10 })).items
    assert.deepEqual(
      items.map((i) => i.notes),
      [{ queue: { wants: 'lmtp' } }, {}],
    )
  })
})
