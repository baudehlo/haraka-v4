import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, it } from 'node:test'
import {
  ipcShapingBackend,
  MAX_ESCALATION,
  MemoryShapingCoordinator,
  SHAPING_GRANT,
  SHAPING_OVERRIDES,
  SHAPING_REPORT,
  SHAPING_WARMUP,
  type ShapingEvent,
  type ShapingOverride,
  shapingHub,
  warmupGrant,
  warmupPeriods,
} from '../src/index.ts'

const event = (o: Partial<ShapingEvent> = {}): ShapingEvent => ({
  rule: 'site:g/0',
  action: 'throttle',
  source: 'ip1',
  site: 'g',
  threshold: 3,
  windowMs: 60_000,
  durationMs: 600_000,
  set: { maxConnections: 1 },
  text: '421 4.7.28 slow down',
  ...o,
})

describe('warm-up grants', () => {
  const HOUR = 3_600_000
  const t = 5 * HOUR + 600_000
  const ask = (n: number, perHour: number | null, perDay: number | null) => ({ source: 'a', n, perHour, perDay })

  it('grants what both caps leave, counted at once, and says when to ask again', () => {
    assert.deepEqual(warmupGrant(ask(5, 3, 10), { hour: 1, day: 1 }, t), {
      granted: 2,
      waitMs: 0,
      sent: { hour: 3, day: 3 },
    })
    assert.deepEqual(warmupGrant(ask(5, 3, 10), { hour: 3, day: 3 }, t), {
      granted: 0,
      waitMs: HOUR - 600_000,
      sent: { hour: 3, day: 3 },
    })
    assert.deepEqual(warmupGrant(ask(5, null, 4), { hour: 0, day: 4 }, t).waitMs, 19 * HOUR - 600_000)
    assert.equal(warmupGrant(ask(5, null, null), { hour: 99, day: 99 }, t).granted, 5)
    assert.equal(warmupGrant(ask(1, 2, null), { hour: 7, day: 7 }, t).granted, 0, 'a lowered cap grants none')
    assert.deepEqual(warmupPeriods(t), { hour: 5, day: 0 })
  })

  it('the coordinator counts every grant per source, hour and day', async () => {
    const now = { t }
    const c = new MemoryShapingCoordinator(() => now.t)
    assert.equal((await c.warmup(ask(2, 3, 4))).granted, 2)
    assert.equal((await c.warmup(ask(2, 3, 4))).granted, 1)
    assert.equal((await c.warmup({ ...ask(2, 3, 4), source: 'b' })).granted, 2)
    now.t += HOUR
    assert.deepEqual(await c.warmup(ask(2, 3, 4)), { granted: 1, waitMs: 0, sent: { hour: 1, day: 4 } })
    c.close()
  })
})

describe('MemoryShapingCoordinator', () => {
  it('fires once the threshold is met within the window', () => {
    const now = { t: 0 }
    const c = new MemoryShapingCoordinator(() => now.t)
    const seen: (readonly ShapingOverride[])[] = []
    c.subscribe((o) => seen.push(o))
    c.report(event())
    now.t = 30_000
    c.report(event())
    now.t = 70_000
    c.report(event())
    assert.equal(seen.length, 0, 'the first match left the window')
    c.report(event())
    assert.equal(seen.length, 1)
    assert.deepEqual(c.overrides(), [
      {
        id: 'site:g/0|ip1|g',
        rule: 'site:g/0',
        action: 'throttle',
        source: 'ip1',
        site: 'g',
        set: { maxConnections: 1 },
        reason: '421 4.7.28 slow down',
        createdAt: 70_000,
        expiresAt: 670_000,
        triggers: 1,
      },
    ])
    c.close()
  })

  it('scopes suspensions to a site or a source', () => {
    const c = new MemoryShapingCoordinator(() => 0)
    c.report(event({ action: 'suspend_site', threshold: 1 }))
    c.report(event({ action: 'suspend_source', threshold: 1, rule: 'default/0' }))
    assert.deepEqual(
      c.overrides().map((o) => [o.id, o.source, o.site]),
      [
        ['site:g/0|*|g', null, 'g'],
        ['default/0|ip1|*', 'ip1', null],
      ],
    )
    c.close()
  })

  it('doubles the duration of a repeat while the last one is live or just ended, up to a cap', () => {
    const now = { t: 0 }
    const c = new MemoryShapingCoordinator(() => now.t)
    const fire = () => {
      c.report(event({ threshold: 1 }))
      return (c.overrides()[0] as ShapingOverride).expiresAt - now.t
    }
    assert.equal(fire(), 600_000)
    now.t = 100_000
    assert.equal(fire(), 1_200_000)
    for (let i = 0; i < 5; i++) fire()
    assert.equal(fire(), 600_000 * MAX_ESCALATION)
    now.t += 600_000 * MAX_ESCALATION + 600_001
    assert.equal(fire(), 600_000)
    c.close()
  })

  it('publishes again when an override ends, and forgets it later', async () => {
    const c = new MemoryShapingCoordinator()
    const seen: number[] = []
    c.subscribe((o) => seen.push(o.length))
    c.report(event({ threshold: 1, durationMs: 20 }))
    assert.deepEqual(seen, [1])
    await new Promise((r) => setTimeout(r, 60))
    assert.deepEqual(seen, [1, 0])
    assert.deepEqual(c.overrides(), [])
    await new Promise((r) => setTimeout(r, 30))
    c.report(event({ threshold: 1, durationMs: 20 }))
    assert.equal(c.overrides()[0]?.triggers, 1)
    c.close()
  })

  it('bounds the keys it counts', () => {
    const c = new MemoryShapingCoordinator(() => 0)
    for (let i = 0; i < 10_050; i++) c.report(event({ site: `s${i}` }))
    for (let i = 0; i < 2; i++) c.report(event({ site: 's0' }))
    assert.deepEqual(c.overrides(), [], 's0 was forgotten, so its count started again')
    c.report(event({ site: 's10049' }))
    c.report(event({ site: 's10049' }))
    assert.equal(c.overrides().length, 1)
    c.close()
  })
})

class Pipe extends EventEmitter {
  sent: unknown[] = []
  send(msg: unknown) {
    this.sent.push(msg)
  }
  override on(ev: 'message', fn: (m: unknown) => void) {
    return super.on(ev, fn)
  }
  override off(ev: 'message', fn: (m: unknown) => void) {
    return super.off(ev, fn)
  }
}

describe('shaping over IPC', () => {
  it('carries reports to the supervisor and overrides back to every worker', () => {
    const workers = [new Pipe(), new Pipe()]
    const backends = workers.map((w) => ipcShapingBackend(w))
    const hub = shapingHub(new MemoryShapingCoordinator(() => 0), (msg) => {
      for (const w of workers) w.emit('message', msg)
    })
    const seen: number[] = []
    const off = backends[1]?.subscribe((o) => seen.push(o.length)) as () => void
    backends[0]?.report(event({ threshold: 1 }))
    const report = workers[0]?.sent[0]
    assert.equal((report as { type: string }).type, SHAPING_REPORT)
    const none = () => assert.fail('no reply')
    assert.equal(hub.message(report, none), true)
    assert.equal(hub.message({ type: 'other' }, none), false)
    assert.equal(hub.message({ type: SHAPING_REPORT }, none), false)
    assert.equal(hub.message({ type: SHAPING_WARMUP, id: 1 }, none), false)
    assert.equal(hub.message(null, none), false)
    assert.equal(backends[0]?.overrides().length, 1)
    assert.deepEqual(seen, [1])
    workers[1]?.emit('message', { type: SHAPING_OVERRIDES, overrides: 'nope' })
    workers[1]?.emit('message', 'haraka:ready')
    assert.equal(backends[1]?.overrides().length, 1)
    const late = new Pipe()
    hub.ready((m) => late.send(m))
    assert.equal((late.sent[0] as { overrides: unknown[] }).overrides.length, 1)
    off()
    for (const b of backends) b.close()
    hub.close()
    assert.equal(workers[0]?.listenerCount('message'), 0)
  })

  it('asks the supervisor for warm-up sends and gets the answer back', async () => {
    const worker = new Pipe()
    const backend = ipcShapingBackend(worker)
    const hub = shapingHub(new MemoryShapingCoordinator(() => 0), () => undefined)
    const ask = { source: 'a', n: 3, perHour: 4, perDay: null }
    const first = backend.warmup(ask)
    const second = backend.warmup(ask)
    assert.equal((worker.sent[0] as { type: string }).type, SHAPING_WARMUP)
    for (const m of worker.sent)
      assert.equal(
        hub.message(m, (r) => worker.emit('message', r)),
        true,
      )
    assert.equal((await first).granted, 3)
    assert.equal((await second).granted, 1)
    worker.emit('message', { type: SHAPING_GRANT, id: 99, grant: {} })
    const unanswered = backend.warmup(ask)
    backend.close()
    hub.close()
    assert.equal(worker.listenerCount('message'), 0)
    assert.equal((await unanswered).granted, 0)
  })

  it("uses the process's own channel by default", () => {
    const b = ipcShapingBackend()
    assert.equal(process.listenerCount('message') > 0, true)
    b.report(event())
    b.close()
  })
})
