import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { createLogger } from '@haraka/core'
import { mergeSnapshots, Registry, renderSnapshot } from '../src/metrics.ts'
import {
  createWorkerMetricsBridge,
  type IpcChannel,
  METRICS_COLLECT,
  METRICS_REPLY,
  METRICS_SCRAPE,
  METRICS_SNAPSHOT,
  supervise,
} from '../src/supervisor.ts'

describe('multi-worker metrics aggregation', () => {
  it('merges counters, gauges and histograms across registries', () => {
    const a = new Registry()
    const b = new Registry()

    a.counter('sessions_total', 'SMTP sessions').inc(undefined, 3)
    b.counter('sessions_total', 'SMTP sessions').inc(undefined, 5)

    a.gauge('sessions_active', 'Open sessions').set(2)
    b.gauge('sessions_active', 'Open sessions').set(4)

    a.counter('transactions_total', 'Txns', ['outcome']).inc({ outcome: 'accept' }, 10)
    b.counter('transactions_total', 'Txns', ['outcome']).inc({ outcome: 'accept' }, 7)
    b.counter('transactions_total', 'Txns', ['outcome']).inc({ outcome: 'reject' }, 2)

    a.histogram('session_duration_seconds', 'Duration', [0.1, 1], ['listener']).observe(0.05, { listener: 'mx' })
    b.histogram('session_duration_seconds', 'Duration', [0.1, 1], ['listener']).observe(0.5, { listener: 'mx' })
    b.histogram('session_duration_seconds', 'Duration', [0.1, 1], ['listener']).observe(2.0, { listener: 'sub' })

    b.counter('only_b_total', 'Only worker B').inc()

    const merged = mergeSnapshots([a.snapshot(), b.snapshot()])
    const text = renderSnapshot(merged)

    assert.match(text, /haraka_sessions_total 8\n/)
    assert.match(text, /haraka_sessions_active 6\n/)
    assert.match(text, /haraka_transactions_total\{outcome="accept"\} 17\n/)
    assert.match(text, /haraka_transactions_total\{outcome="reject"\} 2\n/)
    assert.match(text, /haraka_session_duration_seconds_bucket\{listener="mx",le="0.1"\} 1\n/)
    assert.match(text, /haraka_session_duration_seconds_bucket\{listener="mx",le="1"\} 2\n/)
    assert.match(text, /haraka_session_duration_seconds_bucket\{listener="mx",le="\+Inf"\} 2\n/)
    assert.match(text, /haraka_session_duration_seconds_sum\{listener="mx"\} 0.55\n/)
    assert.match(text, /haraka_session_duration_seconds_count\{listener="mx"\} 2\n/)
    assert.match(text, /haraka_session_duration_seconds_count\{listener="sub"\} 1\n/)
    assert.match(text, /haraka_only_b_total 1\n/)
  })

  it('worker bridge handles collect, scrape, timeout fallback and close', async () => {
    const reg = new Registry()
    reg.counter('hits_total', 'Hits').inc(undefined, 4)

    const listeners = new Set<(m: unknown) => void>()
    const sent: unknown[] = []
    const channel: IpcChannel = {
      send: (m) => void sent.push(m),
      on: (_ev, fn) => void listeners.add(fn),
      off: (_ev, fn) => void listeners.delete(fn),
    }
    const emit = (m: unknown) => {
      for (const fn of [...listeners]) fn(m)
    }

    const bridge = createWorkerMetricsBridge(reg, channel, 40)

    // Responds to METRICS_COLLECT
    emit('ignored')
    emit({ type: METRICS_COLLECT, id: 'c1' })
    const snapMsg = sent.pop() as { type: string; id: string; snapshot: unknown[] }
    assert.equal(snapMsg.type, METRICS_SNAPSHOT)
    assert.equal(snapMsg.id, 'c1')
    assert.equal(snapMsg.snapshot.length, 1)

    // Scrape resolves when METRICS_REPLY arrives
    const p1 = bridge.scrape()
    const req1 = sent.pop() as { type: string; id: string }
    assert.equal(req1.type, METRICS_SCRAPE)
    emit({ type: METRICS_REPLY, id: 'other', text: 'wrong' })
    emit({ type: METRICS_REPLY, id: req1.id, text: 'haraka_hits_total 99\n' })
    assert.equal(await p1, 'haraka_hits_total 99\n')

    // Timeout falls back to local registry
    const fallback = await bridge.scrape()
    assert.match(fallback, /haraka_hits_total 4\n/)

    // close() detaches listeners and resolves in-flight scrape with local metrics
    const p2 = bridge.scrape()
    bridge.close()
    assert.equal(listeners.size, 0)
    assert.match(await p2, /haraka_hits_total 4\n/)
  })

  describe('supervisor IPC aggregation across real worker processes', () => {
    let dir = ''
    after(async () => {
      if (dir) await fs.rm(dir, { recursive: true, force: true })
    })

    it('aggregates metrics from all workers when any worker scrapes', async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'haraka-v4-metrics-sup-'))
      const outFile = path.join(dir, 'scraped.txt')
      const workerScript = path.join(dir, 'worker.mjs')
      const metricsUrl = new URL('../src/metrics.ts', import.meta.url).href
      const supUrl = new URL('../src/supervisor.ts', import.meta.url).href
      await fs.writeFile(
        workerScript,
        `
        import fs from 'node:fs/promises'
        import { Registry } from ${JSON.stringify(metricsUrl)}
        import { createWorkerMetricsBridge, WORKER_READY } from ${JSON.stringify(supUrl)}
        const n = Number(process.env.HARAKA_WORKER)
        const reg = new Registry()
        reg.counter('work_total', 'Work done').inc(undefined, n * 10)
        reg.counter('per_worker_total', 'By worker', ['worker']).inc({ worker: String(n) }, n)
        const bridge = createWorkerMetricsBridge(reg)
        process.send?.(WORKER_READY)
        if (n === 1) {
          setTimeout(async () => {
            const text = await bridge.scrape()
            await fs.writeFile(${JSON.stringify(outFile)}, text)
          }, 300)
        }
        process.on('SIGTERM', () => {
          bridge.close()
          process.exit(0)
        })
        setInterval(() => {}, 1000)
        `,
      )

      const log = createLogger({ sinks: [], level: 'emerg' }, { scope: 'boot' })
      const sup = supervise({
        workers: 2,
        exec: workerScript,
        args: [],
        drainMs: 2000,
        log,
        mode: 'reuseport',
      })
      try {
        let scraped = ''
        const deadline = Date.now() + 8000
        while (Date.now() < deadline) {
          try {
            scraped = await fs.readFile(outFile, 'utf8')
            if (scraped) break
          } catch {
            // waiting for worker 1 to finish scrape
          }
          await new Promise((r) => setTimeout(r, 50))
        }
        assert.match(scraped, /haraka_work_total 30\n/)
        assert.match(scraped, /haraka_per_worker_total\{worker="1"\} 1\n/)
        assert.match(scraped, /haraka_per_worker_total\{worker="2"\} 2\n/)
      } finally {
        await sup.stop()
      }
    })
  })
})
