import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Address } from '@haraka/email-address'
import { createServer, definePlugin, tempfail } from 'haraka'
import { Lanes, ownerRoutes } from '../src/lanes.ts'
import { memoryQueue, recordSink, type Started, start } from './support.ts'

const addr = (a: string) => new Address(`<${a}>`) as never
const domainOf = (a: string) => a.slice(a.indexOf('@') + 1)

/** What each consumer's queue hook was handed: its recipients and the `queue.wants` it saw. */
const handed: { plugin: string; rcpts: string[]; wants: unknown }[] = []
const share = (
  plugin: string,
  ctx: {
    txn: { rcpts: readonly { address: { address: string } }[]; notes: { legacy: { queue?: { wants?: unknown } } } }
  },
) =>
  handed.push({
    plugin,
    rcpts: ctx.txn.rcpts.map((r) => r.address.address),
    wants: ctx.txn.notes.legacy.queue?.wants,
  })

/** An outbound lane: its owner's get_mx resolves the hop at delivery. */
const vault = definePlugin({
  name: 'vault',
  lane: {},
  hooks: {
    rcpt: (_ctx, rcpt) =>
      domainOf(rcpt.address.address) === 'vault.test' ? { action: 'accept', laneKey: 'shard-1' } : undefined,
  },
})

/** A consumer lane: takes its share in the queue hook. Refuses mail to `busy@`. */
const vat = definePlugin({
  name: 'vat',
  lane: { consumer: true },
  hooks: {
    rcpt: (_ctx, rcpt) => (domainOf(rcpt.address.address) === 'vat.test' ? { action: 'accept' } : undefined),
    queue(ctx) {
      if (ctx.txn.rcpts[0]?.lane !== 'vat') return
      share('vat', ctx as never)
      if (ctx.txn.rcpts.some((r) => r.address.user === 'busy')) return tempfail(451, '4.3.0', 'vat is busy')
      return { id: 'vat-1', text: 'into the vat' }
    },
  },
})

/** A second consumer lane that always takes its share. */
const tub = definePlugin({
  name: 'tub',
  lane: { consumer: true },
  hooks: {
    rcpt: (_ctx, rcpt) => (domainOf(rcpt.address.address) === 'tub.test' ? { action: 'accept' } : undefined),
    queue(ctx) {
      if (ctx.txn.rcpts[0]?.lane !== 'tub') return
      share('tub', ctx as never)
      return { id: 'tub-1' }
    },
  },
})

/** An exclusive (in-session) lane, like smtp_forward. */
const relayer = definePlugin({
  name: 'relayer',
  lane: { exclusive: true },
  hooks: {
    rcpt: (_ctx, rcpt) =>
      domainOf(rcpt.address.address).endsWith('fwd.test')
        ? { action: 'accept', laneKey: domainOf(rcpt.address.address) }
        : undefined,
    queue(ctx) {
      if (ctx.txn.rcpts[0]?.lane !== 'relayer') return
      share('relayer', ctx as never)
      return { id: 'fwd-1' }
    },
  },
})

/** Not a lane owner: drops `drop@` into core's discard lane, names an unowned lane for `odd@`, adds a target at DATA. */
const aliases = definePlugin({
  name: 'aliases',
  hooks: {
    mail(ctx) {
      if (ctx.session.remote.ip === '192.0.2.77') ctx.session.setRelaying(true)
    },
    rcpt(_ctx, rcpt) {
      if (rcpt.address.user === 'drop') return { action: 'accept', lane: 'discard' }
      if (rcpt.address.user === 'odd') return { action: 'accept', lane: 'nobody' }
      return undefined
    },
    data_post(ctx) {
      if (ctx.txn.rcpts.some((r) => r.address.user === 'list'))
        ctx.txn.envelope.addRecipient(addr('member@example.com'))
    },
  },
})

describe('recipient lanes', () => {
  let s: Started
  const queue = memoryQueue()
  before(async () => {
    s = await start(
      { plugins: ['aliases', 'vault', 'vat', 'tub', 'relayer'] },
      { plugins: [aliases, vault, vat, tub, relayer], queue },
    )
  })
  after(() => s.stop())

  async function send(rcpts: readonly string[], ip = '192.0.2.9'): Promise<string[]> {
    handed.length = 0
    queue.items.clear()
    const c = s.server.inject('mx', { ip, port: 1 })
    const out: string[] = [(await c.read()).toString()]
    for (const l of ['EHLO x', 'MAIL FROM:<a@sender.test>', ...rcpts.map((r) => `RCPT TO:<${r}>`), 'DATA']) {
      c.write(`${l}\r\n`)
      out.push((await c.read()).toString())
    }
    if (out.at(-1)?.startsWith('354')) {
      c.write('Subject: lanes\r\n\r\nbody\r\n.\r\n')
      out.push((await c.read()).toString())
    }
    await c.end()
    return out.slice(3)
  }

  const queued = () =>
    [...queue.items.values()].map(({ item }) => ({
      rcpts: item.rcpts.map((r) => r.address.address),
      class: item.destination.class,
      lane: item.destination.lane,
      laneKey: item.destination.laneKey,
      relay: item.destination.relay,
      wants: (item.notes.queue as { wants?: string } | undefined)?.wants,
    }))

  it('queues an outbound lane with its lane and key, never a hop, apart from the local recipients', async () => {
    const out = await send(['u@vault.test', 'v@vault.test', 'me@example.com'])
    assert.match(out.at(-1) as string, /^250 2\.0\.0 Message Queued/)
    assert.deepEqual(queued(), [
      {
        rcpts: ['u@vault.test', 'v@vault.test'],
        class: 'remote',
        lane: 'vault',
        laneKey: 'shard-1',
        relay: null,
        wants: 'vault',
      },
      { rcpts: ['me@example.com'], class: 'local', lane: undefined, laneKey: undefined, relay: null, wants: undefined },
    ])
  })

  it('a consumer lane gets the message with only its recipients', async () => {
    const out = await send(['x@vat.test', 'me@example.com'])
    assert.match(out.at(-1) as string, /^250 /)
    assert.deepEqual(handed, [{ plugin: 'vat', rcpts: ['x@vat.test'], wants: 'vat' }])
    assert.deepEqual(
      queued().map((q) => q.rcpts),
      [['me@example.com']],
    )
  })

  it('drop: a recipient accepted into the discard lane is not delivered; the others are', async () => {
    assert.match((await send(['drop@example.com', 'me@example.com'])).at(-1) as string, /^250 /)
    assert.deepEqual(
      queued().map((q) => q.rcpts),
      [['me@example.com']],
    )
    assert.match((await send(['drop@example.com'])).at(-1) as string, /^250 /)
    assert.deepEqual(queued(), [])
    assert.match(s.log.text(), /every recipient is in lane discard/)
  })

  it('a lane no plugin owns only groups: its recipients are queued by domain, with a warning', async () => {
    assert.match((await send(['odd@example.com', 'me@example.com'])).at(-1) as string, /^250 /)
    assert.deepEqual(
      queued().map((q) => [q.rcpts, q.lane]),
      [
        [['odd@example.com'], undefined],
        [['me@example.com'], undefined],
      ],
    )
    assert.match(s.log.text(), /aliases put odd@example\.com in lane 'nobody', which no plugin owns/)
  })

  it('a refusal before anything is delivered refuses the message; after, the share goes to the default queue', async () => {
    const first = await send(['busy@vat.test', 'me@example.com'])
    assert.match(first.at(-1) as string, /^451 4\.3\.0 vat is busy/)
    assert.deepEqual(queued(), [])
    const later = await send(['t@tub.test', 'busy@vat.test'])
    assert.match(later.at(-1) as string, /^250 /)
    assert.deepEqual(
      handed.map((h) => h.plugin),
      ['tub', 'vat'],
    )
    assert.deepEqual(
      queued().map((q) => [q.rcpts, q.class, q.lane]),
      [[['busy@vat.test'], 'remote', undefined]],
    )
    assert.match(s.log.text(), /lane vat refused busy@vat\.test after other recipients were delivered: queued/)
  })

  it('when even the default queue fails after a share was delivered, the client is told to retry', async () => {
    const enqueue = queue.enqueue
    queue.enqueue = async () => {
      throw new Error('disk full')
    }
    try {
      const out = await send(['t@tub.test', 'busy@vat.test'])
      assert.match(out.at(-1) as string, /^451 4\.3\.0 Queuing failed/)
      assert.match(s.log.text(), /busy@vat\.test not queued; the client may send the others the message again/)
    } finally {
      queue.enqueue = enqueue
    }
  })

  it('relayed mail: each share goes through queue_outbound, else the default queue', async () => {
    const out = await send(['x@vat.test', 'someone@remote.test'], '192.0.2.77')
    assert.match(out.at(-1) as string, /^250 /)
    assert.deepEqual(
      queued().map((q) => [q.rcpts, q.class]),
      [
        [['x@vat.test'], 'remote'],
        [['someone@remote.test'], 'remote'],
      ],
    )
  })

  it('an exclusive lane holds no other recipient: either order is a split deferral', async () => {
    const a = await send(['y@fwd.test', 'z@other.fwd.test', 'me@example.com', 'w@fwd.test'])
    assert.deepEqual(
      a.slice(0, 4).map((l) => l.slice(0, 3)),
      ['250', '450', '450', '250'],
    )
    assert.match(a[1] as string, /^450 4\.4\.0 Split transaction, retry soon/)
    // one lane: the transaction goes to the queue chain as it is
    assert.deepEqual(handed, [{ plugin: 'relayer', rcpts: ['y@fwd.test', 'w@fwd.test'], wants: undefined }])
    const b = await send(['me@example.com', 'y@fwd.test'])
    assert.deepEqual(
      b.slice(0, 2).map((l) => l.slice(0, 3)),
      ['250', '450'],
    )
  })

  it('alias targets added at DATA to an in-session lane are queued apart; the forward never widens', async () => {
    const out = await send(['list@fwd.test'])
    assert.match(out.at(-1) as string, /^250 /)
    assert.deepEqual(handed, [{ plugin: 'relayer', rcpts: ['list@fwd.test'], wants: 'relayer' }])
    assert.deepEqual(
      queued().map((q) => [q.rcpts, q.class]),
      [[['member@example.com'], 'local']],
    )
  })
})

describe('Lanes', () => {
  it('names a lane after its owner unless the spec names it; one owner per lane; core owns discard', () => {
    const lanes = new Lanes([
      { name: 'a', lane: {} },
      { name: 'a', lane: {} },
      { name: 'b', lane: { name: 'bee', exclusive: true } },
      { name: 'c' },
    ])
    assert.deepEqual(lanes.get('a'), { name: 'a', owner: 'a', consumer: false, exclusive: false })
    assert.deepEqual(lanes.ownedBy('b'), { name: 'bee', owner: 'b', consumer: true, exclusive: true })
    assert.equal(lanes.ownedBy('c'), undefined)
    assert.equal(lanes.get('discard')?.owner, 'core')
    assert.throws(
      () => new Lanes([{ name: 'x', lane: { name: 'discard' } }]),
      /lane 'discard' of x is already owned by core/,
    )
  })

  it('only the owner answers get_mx for mail in its lane; an orphaned lane gets no answer', () => {
    const plugin = (name: string, lane?: object) =>
      ({
        binding: { plugin: name, position: 0 },
        definition: { kind: 'plugin', name, ...(lane && { lane }), hooks: { get_mx: () => [name], rcpt: () => {} } },
        config: {},
      }) as never
    const plugins = [
      plugin('owner', {}),
      plugin('other'),
      { ...(plugin('none') as object), definition: { kind: 'plugin', name: 'none' } },
    ]
    const lanes = new Lanes(plugins.map((p) => (p as { definition: never }).definition))
    const routed = ownerRoutes(plugins as never, lanes)
    assert.equal(routed[2], plugins[2])
    const ask = (lane?: string) =>
      routed.slice(0, 2).map((p) =>
        (p.definition as unknown as { hooks: { get_mx: (ctx: unknown) => unknown } }).hooks.get_mx({
          delivery: { item: { destination: lane === undefined ? {} : { lane } } },
        }),
      )
    assert.deepEqual(ask(), [['owner'], ['other']])
    assert.deepEqual(ask('owner'), [['owner'], undefined])
    assert.deepEqual(ask('gone'), [undefined, undefined])
    assert.equal(routed[0]?.config, (plugins[0] as unknown as { config: unknown }).config)
  })

  it('a server with two owners of one lane does not boot', async () => {
    const one = definePlugin({ name: 'one', lane: { name: 'same' }, hooks: {} })
    const two = definePlugin({ name: 'two', lane: { name: 'same' }, hooks: {} })
    await assert.rejects(
      createServer({
        config: { plugins: ['one', 'two'], smtp: { main: {} }, http: { main: { enabled: false } }, me: 'mx.test' },
        plugins: [one, two],
        log: { sinks: [recordSink()] },
      }),
      /lane 'same' of two is already owned by one/,
    )
  })
})
