import assert from 'node:assert/strict'
import fs from 'node:fs'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { isPublicAddress, PublicFetchError, publicFetch } from '@haraka/auth'

// FINDINGS.md A9: a client ID metadata document URL is chosen by whoever sends an authorize request. Its host may
// resolve to anything; the fetch must reach public addresses only, pinned to the address it checked.
const fixtures = path.join(import.meta.dirname, '..', '..', '..', 'test', 'fixtures', 'tls')
const cert = fs.readFileSync(path.join(fixtures, 'cert.pem'))
const key = fs.readFileSync(path.join(fixtures, 'key.pem'))
let server: https.Server
let port = 0
let hits = 0
const bodies: Record<string, [number, string]> = {}

before(async () => {
  server = https.createServer({ key, cert }, (req, res) => {
    hits++
    if (req.url === '/slow') return
    const [status, body] = bodies[req.url ?? ''] ?? [404, '']
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
})
after(() => {
  server.closeAllConnections()
  return new Promise<void>((r) => server.close(() => r()))
})

describe('isPublicAddress', () => {
  test('special-purpose ranges and IPv4-embedding IPv6 forms are not public', () => {
    for (const ip of [
      '0.0.0.0',
      '10.1.2.3',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.0.8',
      '192.0.2.1',
      '192.168.1.1',
      '198.18.0.1',
      '198.51.100.1',
      '203.0.113.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::',
      '2001:0:4136:e378::1',
      '2001:db8::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'ff02::1',
      'not-an-address',
    ])
      assert.equal(isPublicAddress(ip), false, ip)
    for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450::1'])
      assert.equal(isPublicAddress(ip), true, ip)
  })
})

describe('publicFetch', () => {
  const opts = { maxBytes: 1024, timeoutMs: 2000, ca: cert }
  const toLocal = async () => [{ address: '127.0.0.1', family: 4 }]

  test('a name that resolves to a non-public address is refused before connecting', async () => {
    const before = hits
    await assert.rejects(
      publicFetch(`https://client.example:${port}/doc.json`, { ...opts, lookup: toLocal }),
      PublicFetchError,
    )
    const mixed = async () => [
      { address: '1.1.1.1', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ]
    await assert.rejects(
      publicFetch(`https://client.example:${port}/doc.json`, { ...opts, lookup: mixed }),
      /10\.0\.0\.1/,
    )
    await assert.rejects(
      publicFetch(`https://client.example/doc.json`, { ...opts, lookup: async () => [] }),
      PublicFetchError,
    )
    await assert.rejects(publicFetch(`https://127.0.0.1:${port}/doc.json`, opts), PublicFetchError)
    await assert.rejects(publicFetch(`https://[::1]:${port}/doc.json`, opts), PublicFetchError)
    await assert.rejects(publicFetch(`http://client.example/doc.json`, opts), /https only/)
    assert.equal(hits, before, 'no request reached the loopback server')
  })

  test('connects to the checked address with the name for TLS; caps the body; no document for other statuses', async () => {
    const allowLocal = { ...opts, lookup: toLocal, allow: () => true }
    bodies['/doc.json'] = [200, '{"client_id":"x"}']
    const res = await publicFetch(`https://bench.local:${port}/doc.json`, allowLocal)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { client_id: 'x' })
    bodies['/big.json'] = [200, 'x'.repeat(5000)]
    await assert.rejects(publicFetch(`https://bench.local:${port}/big.json`, allowLocal), /more than 1024 bytes/)
    bodies['/gone.json'] = [404, 'gone']
    assert.equal((await publicFetch(`https://bench.local:${port}/gone.json`, allowLocal)).ok, false)
    await assert.rejects(
      publicFetch(`https://wrong.name:${port}/doc.json`, allowLocal),
      (e: Error) => !(e instanceof PublicFetchError),
      'the certificate is checked against the name, not the address',
    )
    await assert.rejects(
      publicFetch(`https://bench.local:${port}/slow`, { ...allowLocal, timeoutMs: 100 }),
      /timed out/,
    )
  })
})
