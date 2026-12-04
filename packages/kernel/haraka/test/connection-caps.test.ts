import assert from 'node:assert/strict'
import diagnostics_channel from 'node:diagnostics_channel'
import { describe, it } from 'node:test'
import { bounded, waitFor } from '@haraka/testing'
import { definePlugin } from 'haraka'
import { Client, start } from './support.ts'

describe('listener connection caps (smtp.ini [listener:*])', () => {
  it('answers 421 to a connection over max_connections_per_ip and accepts again once one closes', async () => {
    const s = await start({
      smtp: { 'listener:mx': { host: '127.0.0.1', port: 0, tls: 'none', max_connections_per_ip: 2 } },
    })
    const a = await Client.connect(s.port)
    const b = await Client.connect(s.port)
    await a.read()
    await b.read()
    const c = await Client.connect(s.port)
    assert.equal(await c.read(), '421 4.7.0 Too many connections, try again later')
    a.close()
    // the listener counts a connection out once it sees the close; until then a new one is refused, counting nothing
    const d = await waitFor(async () => {
      const next = await Client.connect(s.port)
      if (/^220 /.test(await next.read())) return next
      next.close()
      return undefined
    }, 'a 220 once a connection closed')
    b.close()
    d.close()
    assert.match(s.log.text(), /refused 127\.0\.0\.1: 2 connections from 127\.0\.0\.1 \(max 2\)/)
    await s.stop()
  })
})

const queued = definePlugin({ name: 'queued', hooks: { queue: () => ({ id: 'Q1', text: 'queued' }) } })

describe('message memory budget (smtp.ini max_message_memory)', () => {
  it('answers 452 4.3.1 to a body that does not fit, and frees what each transaction held', async () => {
    const s = await start(
      { smtp: { main: { host_list: 'example.com', max_message_memory: 4096 } }, plugins: ['queued'] },
      { plugins: [queued] },
    )
    const send = async (c: Client, body: string) => {
      await c.send('MAIL FROM:<a@b.test>')
      await c.send('RCPT TO:<x@example.com>')
      assert.match(await c.send('DATA'), /^354/)
      c.write(`Subject: x\r\n\r\n${body}\r\n.\r\n`)
      return c.read()
    }
    const a = await Client.connect(s.port)
    await a.read()
    await a.send('EHLO a.test')
    assert.equal(await send(a, 'y'.repeat(6000)), '452 4.3.1 Insufficient system storage, try again later')
    // the refused transaction released its bytes: two 3 KB bodies in turn both fit
    assert.match(await send(a, 'z'.repeat(3000)), /^250 /)
    assert.match(await send(a, 'z'.repeat(3000)), /^250 /)
    // a connection that drops mid-DATA releases its bytes too
    const b = await Client.connect(s.port)
    await b.read()
    await b.send('EHLO b.test')
    await b.send('MAIL FROM:<a@b.test>')
    await b.send('RCPT TO:<x@example.com>')
    await b.send('DATA')
    b.write(`Subject: x\r\n\r\n${'w'.repeat(3000)}\r\n`)
    await new Promise((r) => setTimeout(r, 50))
    const aborted = new Promise((resolve) => {
      const ended = (m: unknown) => {
        if ((m as { outcome: string }).outcome !== 'aborted') return
        diagnostics_channel.unsubscribe('haraka:transaction:end', ended)
        resolve(m)
      }
      diagnostics_channel.subscribe('haraka:transaction:end', ended)
    })
    b.close()
    await bounded(aborted, "the dropped connection's transaction to end")
    assert.match(await send(a, 'z'.repeat(3000)), /^250 /)
    assert.match(s.log.text(), /message memory full \(\d+ of 4096 bytes\): 452 at end of data/)
    a.close()
    await s.stop()
  })
})

describe('recipients per transaction (smtp.ini max_recipients)', () => {
  it('answers 452 4.5.3 past the limit, so one transaction cannot fan out without bound', async () => {
    const s = await start({ smtp: { main: { host_list: 'example.com', max_recipients: 2 } } })
    const c = await Client.connect(s.port)
    await c.read()
    await c.send('EHLO a.test')
    await c.send('MAIL FROM:<a@b.test>')
    assert.match(await c.send('RCPT TO:<x@example.com>'), /^250/)
    assert.match(await c.send('RCPT TO:<y@example.com>'), /^250/)
    assert.equal(await c.send('RCPT TO:<z@example.com>'), '452 4.5.3 Too many recipients')
    c.close()
    await s.stop()
  })
})
