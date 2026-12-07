import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import type { QueueItem, QueueStore } from '@haraka/queue'
import { waitFor } from '@haraka/testing'
import { type Sink, startSink, testCerts } from '../../../../conformance/outbound/sink.ts'
import { enqueue, harness } from './support/harness.ts'

const sinks: Sink[] = []
after(() => Promise.all(sinks.map((s) => s.close())))
const sink = async (opts: Parameters<typeof startSink>[0] = {}) => {
  const s = await startSink(opts)
  sinks.push(s)
  return s
}
const selfSigned = { key: testCerts.selfKey, cert: testCerts.selfCert }
const twoMx = {
  'two.test': {
    MX: [
      { exchange: 'mx1.two.test', priority: 1 },
      { exchange: 'mx2.two.test', priority: 2 },
    ],
  },
  'mx1.two.test': { A: ['127.0.0.1'] },
  'mx2.two.test': { A: ['127.0.0.1'] },
}
const required = { mode: 'required', verifyDomains: [], noTlsDomains: [], mtaSts: false } as const

describe('outbound tls=required (v3 #3677)', () => {
  it('skips an MX without STARTTLS and delivers encrypted to the next, whatever its certificate', async () => {
    const plain = await sink()
    const tls = await sink({ tls: selfSigned })
    const h = harness({
      zone: twoMx,
      ports: { 'mx1.two.test': plain.port, 'mx2.two.test': tls.port },
      settings: { tls: required },
    })
    await enqueue(h.store, { to: ['a@two.test'] })
    h.runner.start()
    await waitFor(() => tls.messages.length === 1, 'delivered to mx2')
    assert.equal(plain.messages.length, 0)
    assert.equal(tls.messages[0]?.tls, true)
    await h.close()
  })

  it('defers when no MX offers STARTTLS or the handshake fails', async () => {
    const plain = await sink()
    const broken = await sink({ brokenTls: true })
    const h = harness({
      zone: twoMx,
      ports: { 'mx1.two.test': plain.port, 'mx2.two.test': broken.port },
      settings: { tls: required, retryScheduleMs: [60_000] },
    })
    const [item] = await enqueue(h.store, { to: ['a@two.test'] })
    h.runner.start()
    await waitFor(() => h.runner.counts.deferred === 1, 'deferred')
    assert.equal(plain.messages.length + broken.messages.length, 0)
    const reply = (await h.store.get((item as QueueItem).id))?.rcpts[0]?.lastReply
    assert.equal(reply?.code, 451)
    assert.match(reply?.lines[0] ?? '', /TLS policy required not met/)
    await h.close()
  })

  it("a v3 queue file's force_tls raises opportunistic to required", async () => {
    const plain = await sink()
    const h = harness({ zone: twoMx, ports: { '*': plain.port }, settings: { retryScheduleMs: [60_000] } })
    const store = h.store as QueueStore
    const lease = store.lease.bind(store)
    store.lease = async (...args) =>
      (await lease(...args)).map((l) => ({
        ...l,
        item: {
          ...l.item,
          tlsPolicy: { mode: 'required', requireTls: false, source: 'v3:force_tls', fallbackToCleartext: false },
        },
      }))
    await enqueue(h.store, { to: ['a@two.test'] })
    h.runner.start()
    await waitFor(() => h.runner.counts.deferred === 1, 'deferred')
    assert.equal(plain.messages.length, 0)
    await h.close()
  })
})
