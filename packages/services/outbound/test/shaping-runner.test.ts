import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { type Cancellable, definePluginFor, type Logger } from '@haraka/core'
import type { MxHost, OutboundHooks, OutboundTransport, QueueItem, TlsPolicy } from '@haraka/queue'
import { waitFor } from '@haraka/testing'
import { type Sink, startSink } from '../../../../conformance/outbound/sink.ts'
import { MemoryShapingCoordinator } from '../src/index.ts'
import { enqueue, harness } from './support/harness.ts'

/** Ten domains whose MX hosts are the same pair: one site. */
const zone: Record<string, object> = {
  'mx1.shared.test': { A: ['127.0.0.1'] },
  'mx2.shared.test': { A: ['127.0.0.1'] },
}
for (let i = 0; i < 10; i++) {
  zone[`d${i}.test`] = {
    MX: [
      { exchange: 'mx1.shared.test', priority: 10 },
      { exchange: 'mx2.shared.test', priority: 20 },
    ],
  }
}

/** Holds each delivery `ms` and records the most at once and which source each used. */
function slow(ms: number) {
  let now = 0
  const t: OutboundTransport & { peak: number; binds: (string | undefined)[] } = {
    name: 'slow',
    peak: 0,
    binds: [],
    async deliver(
      item: QueueItem,
      mx: readonly MxHost[],
      _tls: TlsPolicy | null,
      body: ReadableStream<Uint8Array>,
      _l: Logger,
      _s?: Cancellable,
    ) {
      await body.cancel()
      t.binds.push(mx[0]?.bindIp)
      t.peak = Math.max(t.peak, ++now)
      await new Promise((r) => setTimeout(r, ms))
      now--
      return {
        results: item.rcpts.map((rcpt) => ({
          rcpt,
          outcome: 'delivered' as const,
          reply: { code: 250, lines: ['ok'] },
        })),
        report: null,
      }
    },
  }
  return t
}

const toSlow = { transport: 'slow' }

describe('outbound with traffic shaping', () => {
  const sinks: Sink[] = []
  after(() => Promise.all(sinks.map((s) => s.close())))

  it('limits connections per MX site, across every domain of the site', async () => {
    const t = slow(30)
    const h = harness({
      zone,
      transports: [t],
      settings: { maxPerDestination: 5 },
      shaping: { default: { max_connections: 2 } },
    })
    for (let i = 0; i < 10; i++) await enqueue(h.store, { to: [`u@d${i}.test`], destination: toSlow })
    h.runner.start()
    await waitFor(() => h.store.size === 0, 'all delivered')
    await h.close()
    assert.equal(t.peak, 2)
    assert.equal(h.runner.counts.delivered, 10)
  })

  it('keeps per-domain limits only when shaping is off', async () => {
    const t = slow(30)
    const h = harness({ zone, transports: [t], settings: { maxPerDestination: 5 } })
    for (let i = 0; i < 10; i++) await enqueue(h.store, { to: [`u@d${i}.test`], destination: toSlow })
    h.runner.start()
    await waitFor(() => h.store.size === 0, 'all delivered')
    await h.close()
    assert.ok(t.peak > 2, `peak ${t.peak}`)
  })

  it('keeps to the message rate of a site', async () => {
    const t = slow(0)
    const h = harness({ zone, transports: [t], shaping: { default: { max_message_rate: '20/s' } } })
    for (let i = 0; i < 30; i++) await enqueue(h.store, { to: [`u${i}@d${i % 10}.test`], destination: toSlow })
    const t0 = Date.now()
    h.runner.start()
    await waitFor(() => h.store.size === 0, 'all delivered')
    const ms = Date.now() - t0
    await h.close()
    assert.ok(ms >= 400, `30 messages at 20/s with a burst of 20 took ${ms} ms`)
    assert.equal(h.runner.counts.delayed, 0, 'nothing was leased before the rate allowed it')
  })

  it('sends from the chosen source with its EHLO name', async () => {
    const s = await startSink()
    sinks.push(s)
    const h = harness({
      zone,
      ports: { '*': s.port },
      shaping: { sources: { a: { address: '127.0.0.1', ehlo: 'a.out.test' }, b: {} } },
    })
    await enqueue(h.store, { to: ['u@d1.test'] })
    await enqueue(h.store, { to: ['u@d2.test'] })
    h.runner.start()
    await waitFor(() => s.messages.length === 2, 'both delivered')
    await h.close()
    const ehlo = s.commands.filter((c) => / EHLO /.test(c)).map((c) => c.split(' ')[2])
    assert.deepEqual(ehlo.toSorted(), ['a.out.test', 'out.test'])
  })

  it('select_egress picks the pool; a bound pool is the default it sees, and an undefined name keeps the default', async () => {
    const t = slow(0)
    const seen: string[] = []
    const picker = definePluginFor<OutboundHooks>()({
      name: 'picker',
      hooks: {
        select_egress: (ctx, pool) => {
          seen.push(pool)
          const campaign = ctx.delivery.item.destination.campaign
          return campaign === 'vip-me' ? 'vip' : campaign === 'typo' ? 'nosuch' : pool
        },
      },
    })
    const h = harness({
      zone,
      transports: [t],
      plugins: [picker],
      shaping: {
        sources: { a: { address: '192.0.2.1' }, vip: { address: '192.0.2.9' } },
        pools: { default: ['a'], vip: ['vip'] },
      },
    })
    await enqueue(h.store, { to: ['u@d1.test'], campaign: 'vip-me', destination: toSlow })
    await enqueue(h.store, { to: ['u@d2.test'], campaign: 'typo', destination: toSlow })
    await enqueue(h.store, { to: ['u@d3.test'], pool: 'vip', destination: toSlow })
    h.runner.start()
    await waitFor(() => h.store.size === 0, 'all delivered')
    await h.close()
    assert.deepEqual(t.binds.toSorted(), ['192.0.2.1', '192.0.2.9', '192.0.2.9'])
    assert.deepEqual(seen.toSorted(), ['default', 'default', 'vip'])
    assert.ok(h.kit.lines.some((l) => /select_egress named pool 'nosuch'/.test(l)))
  })

  it("routes an authenticated sender's pool header and removes the header", async () => {
    const s = await startSink()
    sinks.push(s)
    const t = slow(0)
    const h = harness({
      zone,
      transports: [t],
      ports: { '*': s.port },
      shaping: {
        sources: { a: { address: '192.0.2.1' }, vip: { address: '127.0.0.1', ehlo: 'vip.out.test' } },
        pools: { default: ['a'], vip: ['vip'] },
        pool_selection: { header: 'X-Haraka-Pool' },
      },
    })
    const body = 'X-Haraka-Pool: vip\r\nFrom: <a@src.test>\r\nSubject: hi\r\n\r\nbody\r\n'
    await enqueue(h.store, { to: ['u@d1.test'], auth: true, body })
    await enqueue(h.store, { to: ['u@d2.test'], body, destination: toSlow })
    h.runner.start()
    await waitFor(() => s.messages.length === 1 && t.binds.length === 1, 'delivered')
    await h.close()
    const got = s.messages[0]?.body.toString() ?? ''
    assert.ok(!/x-haraka-pool/i.test(got), got)
    assert.match(got, /^From: <a@src.test>\r\n/)
    assert.ok(s.commands.some((c) => c.endsWith('EHLO vip.out.test')))
    assert.deepEqual(t.binds, ['192.0.2.1'], 'an unauthenticated sender cannot pick a pool')
  })

  it('puts an item off when its pool has no room, without using an attempt', async () => {
    const t = slow(0)
    const h = harness({
      zone,
      transports: [t],
      shaping: {
        sources: { a: {}, off: { enabled: false } },
        pools: { dark: ['off'] },
        pool_selection: { tenants: { t1: 'dark' } },
      },
    })
    await enqueue(h.store, { to: ['u@d1.test'], tenant: 't1', destination: toSlow })
    h.runner.start()
    await waitFor(() => h.runner.counts.delayed === 1, 'delayed')
    const [item] = await h.store.list({}, { limit: 10 }).then((r) => r.items)
    await h.close()
    assert.equal(item?.rcpts[0]?.attempts, 0, 'no recipient was tried')
    assert.ok((item?.nextAttemptAt ?? 0) > Date.now() + 500)
    assert.equal(t.binds.length, 0)
  })

  it('backs off a site when its replies match an automation rule', async () => {
    const s = await startSink({ onRcpt: () => ({ code: 421, enhanced: '4.7.28', lines: ['slow down'] }) })
    sinks.push(s)
    const backend = new MemoryShapingCoordinator()
    const h = harness({
      zone,
      ports: { '*': s.port },
      settings: { retryScheduleMs: [60_000] },
      shapingBackend: backend,
      shaping: {
        default: {
          max_connections: 1,
          automation: [
            { match: '^421 4\\.7\\.28 ', action: 'suspend_site', duration: '10m', threshold: 2, window: '1m' },
          ],
        },
      },
    })
    for (let i = 0; i < 6; i++) await enqueue(h.store, { to: [`u@d${i}.test`] })
    h.runner.start()
    await waitFor(() => backend.overrides().length === 1, 'override')
    await new Promise((r) => setTimeout(r, 100))
    await h.close()
    assert.deepEqual(
      backend.overrides().map((o) => [o.action, o.site]),
      [['suspend_site', 'mx:mx1.shared.test,mx2.shared.test']],
    )
    assert.equal(h.runner.counts.deferred, 2, 'no attempt after the suspension')
  })
})
