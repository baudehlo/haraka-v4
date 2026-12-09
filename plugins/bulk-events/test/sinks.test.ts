import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createS3Client } from '@haraka/blob-s3'
import type { DeliveryEvent, EventBatch } from '@haraka/core'
import { addressList } from '@haraka/core/public-net'
import { eventId, fileSink, s3Sink, webhookSignature, webhookSink } from '../src/index.ts'
import { tempDir } from './support/index.ts'

const event = (n: number): DeliveryEvent => ({
  v: 1,
  id: eventId('delivered', 'Q1', 1, `r${n}@example.net`),
  time: '2026-12-08T12:00:00.000Z',
  type: 'delivered',
  queueId: 'Q1',
  messageId: null,
  traceId: 't',
  tenant: null,
  sender: 'a@example.org',
  recipient: `r${n}@example.net`,
  attempt: 1,
  destination: { domain: 'example.net', class: 'remote', mx: 'mx', ip: null, site: null },
  source: null,
  lane: null,
  campaign: null,
  pool: null,
  reply: { code: 250, enhanced: '2.0.0', text: 'ok' },
})
const batch = (...ns: number[]): EventBatch => {
  const events = ns.map(event)
  return { events, ndjson: events.map((e) => `${JSON.stringify(e)}\n`).join('') }
}

interface Received {
  readonly method: string
  readonly url: string
  readonly headers: http.IncomingHttpHeaders
  readonly body: string
}

/** An HTTP receiver on loopback answering `status()` and keeping every request. */
async function receiver(status: () => number = () => 200, location?: string) {
  const got: Received[] = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c: Buffer) => {
      body += c.toString()
    })
    req.on('end', () => {
      got.push({ method: req.method as string, url: req.url as string, headers: req.headers, body })
      res.writeHead(status(), location ? { location } : {}).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return { got, port, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

describe('webhook sink', () => {
  let r: Awaited<ReturnType<typeof receiver>>
  let status = 200
  before(async () => {
    r = await receiver(() => status)
  })
  after(() => r.close())
  const loopback = addressList(['127.0.0.0/8'])

  it('POSTs NDJSON with the event count and an HMAC signature over the time and body', async () => {
    status = 204
    const sink = webhookSink({
      name: 'webhook',
      url: `http://127.0.0.1:${r.port}/hook`,
      secret: 's3cret',
      timeoutMs: 5000,
      allow: loopback,
      now: () => 1_765_195_200_000,
    })
    const b = batch(1, 2)
    await sink.send(b, new AbortController().signal)
    const req = r.got.at(-1) as Received
    assert.deepEqual(
      [req.method, req.url, req.headers['content-type'], req.headers['x-haraka-event-count'], req.body],
      ['POST', '/hook', 'application/x-ndjson', '2', b.ndjson],
    )
    assert.equal(req.headers['x-haraka-signature'], webhookSignature('s3cret', 1_765_195_200, b.ndjson))
    assert.match(req.headers['x-haraka-signature'] as string, /^t=1765195200,v1=[0-9a-f]{64}$/)
  })

  it('sends no signature without a secret, and fails on a non-2xx answer', async () => {
    status = 503
    const sink = webhookSink({
      name: 'webhook',
      url: `http://127.0.0.1:${r.port}/`,
      secret: null,
      timeoutMs: 5000,
      allow: loopback,
    })
    await assert.rejects(sink.send(batch(1), new AbortController().signal), /webhook webhook answered 503/)
    assert.equal(r.got.at(-1)?.headers['x-haraka-signature'], undefined)
  })

  it('SSRF guard: a loopback, private or link-local target is refused before any request', async () => {
    const before = r.got.length
    for (const url of [
      `http://127.0.0.1:${r.port}/`,
      `http://localhost:${r.port}/`,
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/',
      'http://[::1]/',
    ]) {
      const sink = webhookSink({ name: 'webhook', url, secret: null, timeoutMs: 5000 })
      await assert.rejects(sink.send(batch(1), new AbortController().signal), { code: 'NON_PUBLIC_ADDRESS' }, url)
    }
    assert.equal(r.got.length, before)
  })

  it('SSRF guard: a redirect is not followed and fails the batch', async () => {
    const redirect = await receiver(() => 307, 'http://169.254.169.254/')
    try {
      const sink = webhookSink({
        name: 'webhook',
        url: `http://127.0.0.1:${redirect.port}/`,
        secret: null,
        timeoutMs: 5000,
        allow: loopback,
      })
      await assert.rejects(sink.send(batch(1), new AbortController().signal), /answered 307/)
      assert.equal(redirect.got.length, 1)
    } finally {
      await redirect.close()
    }
  })
})

describe('s3 sink', () => {
  it('PUTs one NDJSON object per batch under a key made from the batch, so a re-send overwrites it', async () => {
    const r = await receiver()
    try {
      const client = createS3Client({
        endpoint: `http://127.0.0.1:${r.port}`,
        bucket: 'ev',
        accessKeyId: 'k',
        secretAccessKey: 's',
        forcePathStyle: true,
      })
      const sink = s3Sink({ name: 's3', client, prefix: 'events/' })
      const b = batch(1, 2, 3)
      await sink.send(b, new AbortController().signal)
      await sink.send(b, new AbortController().signal)
      await sink.send({ events: [], ndjson: '' }, new AbortController().signal)
      assert.equal(r.got.length, 2)
      assert.equal(r.got[0]?.url, r.got[1]?.url)
      assert.equal(r.got[0]?.url, `/ev/events/2026/12/08/${b.events[0]?.id}-3.ndjson`)
      assert.deepEqual([r.got[0]?.method, r.got[0]?.body], ['PUT', b.ndjson])
    } finally {
      await r.close()
    }
  })
})

describe('file sink', () => {
  it('appends batches and rotates at rotateBytes', async () => {
    const t = await tempDir()
    try {
      const file = path.join(t.dir, 'log', 'events.ndjson')
      const one = batch(1).ndjson.length
      const sink = fileSink({ name: 'file', path: file, rotateBytes: one * 2, now: () => 42 })
      await sink.send(batch(1), new AbortController().signal)
      await sink.send(batch(2), new AbortController().signal)
      await sink.send(batch(3), new AbortController().signal)
      await sink.close?.()
      assert.equal(await fsp.readFile(`${file}.42`, 'utf8'), batch(1, 2).ndjson)
      assert.equal(await fsp.readFile(file, 'utf8'), batch(3).ndjson)
      const never = fileSink({ name: 'file', path: file, rotateBytes: 0 })
      await never.send(batch(4), new AbortController().signal)
      await never.close?.()
      await never.close?.()
      assert.equal(await fsp.readFile(file, 'utf8'), batch(3, 4).ndjson)
    } finally {
      await t.remove()
    }
  })
})
