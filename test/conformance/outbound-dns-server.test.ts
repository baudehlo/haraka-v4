import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import net from 'node:net'
import { describe, it } from 'node:test'
import { startDnsServer } from '../../conformance/outbound/dns-server.ts'

describe('outbound DNS server fixture', () => {
  it('rejects, leaving nothing listening, when the UDP twin of its port is taken', async () => {
    const held = dgram.createSocket('udp4')
    await new Promise<void>((r) => held.bind(0, '127.0.0.1', r))
    const port = held.address().port
    try {
      await assert.rejects(startDnsServer({}, { port }), { code: 'EADDRINUSE' })
      const probe = net.createServer()
      await new Promise<void>((resolve, reject) => {
        probe.once('error', reject)
        probe.listen(port, '127.0.0.1', resolve)
      })
      await new Promise((r) => probe.close(r))
    } finally {
      await new Promise<void>((r) => held.close(r))
    }
  })
})
