import assert from 'node:assert/strict'
import net from 'node:net'
import { describe, it } from 'node:test'
import type { ListenerName, Logger, SessionId } from '@haraka/core'
import { createWireDriver, type ProtocolHandler, type RunningListener } from '@haraka/wire'
import { lmtpSend } from '../../../../conformance/clients/lmtp.ts'
import { assertLogIds, LogCapture, writerSource } from '../../../../tools/log-ids/index.ts'
import { createDeliverService, createLmtpHandler, type DeliverService, type LmtpHandlerOptions } from '../src/index.ts'
import { reply } from '../src/replies.ts'
import { memoryDirectory } from './support/directory.ts'
import { counts, logger, MESSAGE, memoryStore, stored } from './support/harness.ts'

async function serve(
  handler: ProtocolHandler<unknown, unknown>,
  log: Logger,
  newId?: () => SessionId,
): Promise<RunningListener & { port: number }> {
  const listener = await createWireDriver(newId ? { newId } : {}).listen(
    {
      options: {
        listener: { name: 'lmtp' as ListenerName, protocol: 'lmtp', host: '127.0.0.1', port: 0, implicitTls: false },
        tls: { mode: 'none', certStore: { name: 'none', lookup: async () => null } },
        proxy: { enabled: false, versions: [1, 2], trusted: [], headerTimeoutMs: 30_000 },
        timeouts: { idleMs: 30_000, writeStallMs: 30_000 },
        backpressure: { readHighWaterMark: 1 << 20, writeHighWaterMark: 1 << 20, corkPerTurn: true },
        logProtocol: false,
      },
      reusePort: false,
      backlog: 16,
      handler,
    },
    log,
  )
  return Object.assign(listener, { port: listener.info.port })
}

function setup(extra: Partial<LmtpHandlerOptions> = {}, onLine?: (l: string) => void) {
  const directory = memoryDirectory({
    principals: [
      { name: 'alice', emails: ['alice@example.com'] },
      { name: 'bob', emails: ['bob@example.com'] },
      { name: 'carol', emails: ['carol@example.com'] },
    ],
    aliases: { 'sales@example.com': ['bob@example.com'] },
    domains: [{ name: 'example.com' }],
  })
  const store = memoryStore()
  const { log, lines } = logger(onLine)
  const deliver = createDeliverService({ directory, store, log })
  const handler = createLmtpHandler({ deliver, me: 'lmtp.test', ...extra }) as ProtocolHandler<unknown, unknown>
  return { directory, store, log, lines, deliver, handler }
}

/** A raw client: send lines, read until a final reply line count is reached. */
async function raw(port: number, script: (send: (s: string, replies?: number) => Promise<string[]>) => Promise<void>) {
  const socket = net.connect(port, '127.0.0.1')
  socket.setEncoding('latin1')
  let buf = ''
  let wake: () => void = () => {}
  socket.on('data', (c: string) => {
    buf += c
    wake()
  })
  const finals = async (n: number) => {
    for (;;) {
      const lines = buf.split('\r\n')
      const done = lines.slice(0, -1).filter((l) => /^\d{3} /.test(l)).length
      if (done >= n) {
        const out = lines.slice(0, -1)
        buf = lines[lines.length - 1] as string
        return out
      }
      await new Promise<void>((r) => {
        wake = r
      })
    }
  }
  await finals(1)
  await script(async (s, replies = 1) => {
    socket.write(s)
    return finals(replies)
  })
  socket.end()
}

describe('LMTP-in', () => {
  it('answers one reply per recipient after DATA, in RCPT order (RFC 2033 §4.2)', async () => {
    const s = setup()
    s.directory.failing.add('carol@example.com')
    const server = await serve(s.handler, s.log)
    try {
      const replies = await lmtpSend(
        server.port,
        ['alice@example.com', 'nobody@example.com', 'sales@example.com', 'carol@example.com'],
        MESSAGE,
      )
      assert.deepEqual(replies, [
        '250 2.0.0 <alice@example.com> delivered',
        '550 5.1.1 <nobody@example.com>: no such user here',
        '250 2.0.0 <sales@example.com> delivered',
        '451 4.4.3 <carol@example.com>: directory unavailable, try again later',
      ])
      assert.equal(await stored(s.store, 'alice', 'INBOX'), MESSAGE)
      assert.deepEqual(await counts(s.store, 'bob'), { INBOX: 1 })
    } finally {
      await server.drain(100)
    }
  })

  it('refuses at RCPT with checkRcpt, and sends 552 per recipient for an oversized message', async () => {
    const s = setup({
      checkRcpt: async (rcpt) => (rcpt.user === 'nobody' ? reply(550, '5.1.1', 'no such user') : null),
      maxMessageBytes: 200,
    })
    const server = await serve(s.handler, s.log)
    try {
      assert.deepEqual(await lmtpSend(server.port, ['nobody@example.com'], MESSAGE), ['550 5.1.1 no such user'])
      const big = `${MESSAGE}${'x'.repeat(300)}\r\n`
      assert.deepEqual(
        await lmtpSend(server.port, ['alice@example.com', 'nobody@example.com', 'bob@example.com'], big),
        ['550 5.1.1 no such user', '552 5.3.4 Message too big', '552 5.3.4 Message too big'],
      )
    } finally {
      await server.drain(100)
    }
  })

  it('speaks LHLO, BDAT, RSET, NOOP, VRFY and QUIT, and refuses unknown commands', async () => {
    const s = setup()
    const server = await serve(s.handler, s.log)
    try {
      await raw(server.port, async (send) => {
        const lhlo = await send('LHLO client\r\n')
        assert.deepEqual(lhlo, [
          '250-lmtp.test',
          '250-PIPELINING',
          '250-8BITMIME',
          '250-SMTPUTF8',
          '250-SIZE 52428800',
          '250-ENHANCEDSTATUSCODES',
          '250 CHUNKING',
        ])
        assert.deepEqual(await send('NOOP\r\n'), ['250 2.0.0 OK'])
        assert.deepEqual(await send('VRFY alice\r\n'), ['252 2.5.2 Cannot VRFY user, but will accept message'])
        assert.deepEqual(await send('MAIL FROM:<>\r\n'), ['250 2.1.0 <> sender ok'])
        assert.deepEqual(await send('RSET\r\n'), ['250 2.0.0 OK'])
        assert.deepEqual(await send('HELP\r\n'), ['502 5.5.1 Command not implemented'])
        await send('MAIL FROM:<a@example.net>\r\n')
        await send('RCPT TO:<alice@example.com>\r\n')
        await send('RCPT TO:<bob@example.com>\r\n')
        const half = Math.floor(MESSAGE.length / 2)
        assert.deepEqual(await send(`BDAT ${half}\r\n${MESSAGE.slice(0, half)}`), [`250 2.0.0 ${half} octets received`])
        const rest = MESSAGE.slice(half)
        assert.deepEqual(await send(`BDAT ${rest.length} LAST\r\n${rest}`, 2), [
          '250 2.0.0 <alice@example.com> delivered',
          '250 2.0.0 <bob@example.com> delivered',
        ])
        assert.deepEqual(await send('QUIT\r\n'), ['221 2.0.0 lmtp.test closing connection'])
      })
      assert.equal(await stored(s.store, 'bob', 'INBOX'), MESSAGE)
    } finally {
      await server.drain(100)
    }
  })

  it('answers 451 for every recipient when delivery throws or returns nothing', async () => {
    for (const deliver of [
      {
        deliver: async () => {
          throw new Error('boom')
        },
      },
      { deliver: async () => new Map() },
    ] as DeliverService[]) {
      const s = setup({ deliver })
      const server = await serve(s.handler, s.log)
      try {
        const replies = await lmtpSend(server.port, ['alice@example.com', 'bob@example.com'], MESSAGE)
        assert.deepEqual(
          replies.map((r) => r.slice(0, 9)),
          ['451 4.3.0', '451 4.3.0'],
        )
      } finally {
        await server.drain(100)
      }
    }
  })

  it('delivers a cross-domain directory alias over LMTP without bouncing to outbound (aliases#25)', async () => {
    const directory = memoryDirectory({
      principals: [{ name: 'me', emails: ['me@second.domain'] }],
      aliases: { 'me@first.domain': ['me@second.domain'] },
      domains: [{ name: 'first.domain' }, { name: 'second.domain' }],
    })
    const store = memoryStore()
    const { log } = logger()
    const deliver = createDeliverService({ directory, store, log })
    const handler = createLmtpHandler({ deliver, me: 'lmtp.test' }) as ProtocolHandler<unknown, unknown>
    const server = await serve(handler, log)
    try {
      const replies = await lmtpSend(server.port, ['me@first.domain'], MESSAGE)
      assert.deepEqual(replies, ['250 2.0.0 <me@first.domain> delivered'])
      assert.equal(await stored(store, 'me', 'INBOX'), MESSAGE)
    } finally {
      await server.drain(100)
    }
  })

  it('every line carries the connection and transaction ids', async () => {
    const source = writerSource()
    const capture = new LogCapture([source])
    const s = setup({}, source.write)
    const server = await serve(s.handler, s.log, () => 'L1' as SessionId)
    try {
      capture.sessionStart('L1')
      capture.txnStart('L1', 1)
      capture.deliveryStart('L1.1')
      await lmtpSend(server.port, ['alice@example.com', 'nobody@example.com'], MESSAGE)
    } finally {
      await server.drain(100)
    }
    capture.stop()
    assert.ok(capture.lines.some((l) => l.includes('"queue_id":"L1.1"') && l.includes('"txn_id":"L1.1"')))
    assertLogIds(capture)
  })
})
