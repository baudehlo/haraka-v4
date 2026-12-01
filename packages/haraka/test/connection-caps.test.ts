import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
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
    await new Promise((r) => setTimeout(r, 50))
    const d = await Client.connect(s.port)
    assert.match(await d.read(), /^220 /)
    b.close()
    d.close()
    assert.match(s.log.text(), /refused 127\.0\.0\.1: 2 connections from 127\.0\.0\.1 \(max 2\)/)
    await s.stop()
  })
})
