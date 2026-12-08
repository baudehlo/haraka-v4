import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { hintQueue, type QueueStore, queueStoreRef } from '@haraka/queue'
import { waitFor } from '@haraka/testing'
import { createServer as createMta, definePlugin } from 'haraka'
import { type Sink, startSink } from '../../../../conformance/outbound/sink.ts'
import { dropSchema, freshSchema, lazyPostgres } from '../../../../conformance/store/postgres.ts'
import { Client, recordSink } from './support.ts'

type Mta = Awaited<ReturnType<typeof createMta>>

const db = lazyPostgres()
after(() => db.stop())

const relayAll = definePlugin({ name: 'relay_all', hooks: { connect: (ctx) => void ctx.session.setRelaying(true) } })

/** An install in `dir` on the shared queue: `outbound` delivers to the sink, else it only accepts. */
async function mta(
  dir: string,
  queue: string,
  o: { outbound?: { sink: Sink; poll: string }; plugins?: ReturnType<typeof definePlugin>[] },
): Promise<Mta> {
  const config = path.join(dir, 'config')
  fs.mkdirSync(config, { recursive: true })
  const files: Record<string, string> = {
    services: o.outbound ? 'smtp\noutbound\n' : 'smtp\n',
    plugins: `relay_all\n${(o.plugins ?? []).map((p) => `${p.name}\n`).join('')}`,
    'smtp.ini': '[main]\nhost_list=local.test\n[listener:mx]\nhost=127.0.0.1\nport=0\ntls=none\n',
    'http.ini': '[main]\nenabled=false\n',
    'queue.ini': queue,
    ...(o.outbound && {
      'outbound.ini': `[main]\npoll=${o.outbound.poll}\n[relay]\nhost=127.0.0.1\nport=${o.outbound.sink.port}\n[tls]\nmode=none\n`,
    }),
  }
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(config, f), text)
  return createMta({
    config: { dir: config },
    plugins: [relayAll, ...(o.plugins ?? [])],
    log: { sinks: [recordSink()] },
  })
}

async function send(server: Mta, subject: string): Promise<void> {
  const port = (await server.listen())[0]?.info.port as number
  const c = await Client.connect(port)
  await c.read()
  await c.send('EHLO c.test')
  await c.send('MAIL FROM:<sender@src.test>')
  assert.match(await c.send('RCPT TO:<to@far.test>'), /^250 /)
  await c.send('DATA')
  c.write(`Subject: ${subject}\r\n\r\nbody\r\n.\r\n`)
  assert.match(await c.read(), /^250 /)
  c.close()
}

describe('queue.ini store = postgres', () => {
  it('needs [postgres] url', async () => {
    await assert.rejects(
      createMta({ config: { http: { main: { enabled: false } }, queue: { main: { store: 'postgres' } } } }),
      { code: 'CONFIG_INVALID', message: /needs \[postgres\] url/ },
    )
  })

  for (const hinted of [true, false]) {
    it(
      hinted
        ? 'mail another host queued goes out at once when a hint-source plugin calls hintQueue'
        : 'mail another host queued goes out on the poll without any hint',
      async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-queue-pg-mta-'))
        const url = await db.url()
        const schema = freshSchema()
        const queue = `[main]\nstore=postgres\n[postgres]\nurl=${url}\nschema=${schema}\ndir=${path.join(dir, 'bodies')}\n`
        let store: QueueStore | undefined
        const hintSource = definePlugin({
          name: 'hint_source',
          setup: (env) => {
            store = env.services.get(queueStoreRef)
          },
        })
        let sink: Sink | undefined
        const servers: Mta[] = []
        try {
          sink = await startSink({})
          const poll = hinted ? '1h' : '200ms'
          const sender = await mta(path.join(dir, 'a'), queue, {
            outbound: { sink, poll },
            plugins: hinted ? [hintSource] : [],
          })
          servers.push(sender)
          await sender.listen()
          assert.equal(sender.services.get(queueStoreRef).name, 'postgres')
          // a second install on the same queue that only accepts mail: its enqueue tells the first nothing
          const acceptor = await mta(path.join(dir, 'b'), queue, {})
          servers.push(acceptor)
          await send(acceptor, 'shared queue')
          if (hinted) {
            await new Promise((r) => setTimeout(r, 300))
            assert.equal(sink.messages.length, 0)
            await hintQueue(store as QueueStore, '*')
          }
          const msg = await waitFor(() => sink?.messages[0], 'the relayed message')
          assert.deepEqual(msg.to, ['to@far.test'])
          assert.match(msg.body.toString(), /^Subject: shared queue\r\n/m)
        } finally {
          for (const s of servers) await s.close()
          await sink?.close()
          await dropSchema(url, schema)
          fs.rmSync(dir, { recursive: true, force: true })
        }
      },
    )
  }
})
