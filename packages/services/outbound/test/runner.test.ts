import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { type Sink, startSink } from '../../../../conformance/outbound/sink.ts'
import { waitFor } from '@haraka/testing'
import { enqueue, harness } from './support/harness.ts'

const zone = (extra = {}) => ({
  'example.test': { MX: [{ exchange: 'mx.example.test', priority: 10 }] },
  'mx.example.test': { A: ['127.0.0.1'] },
  'src.test': { MX: [{ exchange: 'mx.src.test', priority: 10 }] },
  'mx.src.test': { A: ['127.0.0.1'] },
  ...extra,
})

describe('runner: delivery end to end', () => {
  const sinks: Sink[] = []
  after(() => Promise.all(sinks.map((s) => s.close())))

  it('delivers a message to the MX and completes the item', async () => {
    const sink = await startSink()
    sinks.push(sink)
    const h = harness({ zone: zone(), ports: { '*': sink.port } })
    await enqueue(h.store, { to: ['b@example.test', 'c@example.test'] })
    h.runner.start()
    await waitFor(() => h.store.size === 0, 'delivery')
    await h.close()
    assert.equal(sink.messages.length, 1)
    assert.deepEqual(sink.messages[0]?.to, ['b@example.test', 'c@example.test'])
    assert.match(sink.messages[0]?.body.toString() ?? '', /\r\n\.leading dot\r\n/)
    assert.equal(h.runner.counts.delivered, 1)
  })
})
