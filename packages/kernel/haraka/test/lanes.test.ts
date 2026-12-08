import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Address } from '@haraka/email-address'
import { createServer, definePlugin } from 'haraka'
import { Lanes, scopeHooks, withExclusiveShare } from '../src/lanes.ts'
import { memoryQueue, recordSink, type Started, start } from './support.ts'

const addr = (a: string) => new Address(`<${a}>`) as never
const domainOf = (a: string) => a.slice(a.indexOf('@') + 1)

/** What each queue hook was handed. */
const handed: { plugin: string; rcpts: string[] }[] = []

/** A delivery lane: its owner's get_mx resolves the hop at delivery. */
const vault = definePlugin({
  name: 'vault',
  lane: {},
  hooks: {
    rcpt: (_ctx, rcpt) =>
      domainOf(rcpt.address.address) === 'vault.test' ? { action: 'accept', key: 'shard-1' } : undefined,
    get_mx: () => [{ exchange: 'vault.local', priority: 0, port: 25, lmtp: false, fromDns: false }],
    queue(ctx) {
      handed.push({ plugin: 'vault', rcpts: ctx.txn.rcpts.map((r) => r.address.address) })
    },
  },
})

/** An exclusive lane, like an in-session forward. */
const relayer = definePlugin({
  name: 'relayer',
  lane: { exclusive: true },
  hooks: {
    rcpt: (_ctx, rcpt) => (domainOf(rcpt.address.address) === 'fwd.test' ? { action: 'accept' } : undefined),
    queue(ctx) {
      handed.push({ plugin: 'relayer', rcpts: ctx.txn.rcpts.map((r) => r.address.address) })
      return { id: 'fwd-1', text: 'forwarded' }
    },
  },
})

/** Owns no lane: names core's and unregistered lanes. */
const namer = definePlugin({
  name: 'namer',
  hooks: {
    rcpt(_ctx, rcpt) {
      if (rcpt.address.user === 'drop') return { action: 'accept', lane: 'discard' }
      if (rcpt.address.user === 'odd') return { action: 'accept', lane: 'nobody' }
      if (rcpt.address.user === 'team')
        return { action: 'accept', targets: [addr('u@vault.test'), addr('me@example.com')] }
      return undefined
    },
  },
})

describe('recipient lanes (native plugins)', () => {
  let s: Started
  const queue = memoryQueue()
  before(async () => {
    s = await start({ plugins: ['namer', 'vault', 'relayer'] }, { plugins: [namer, vault, relayer], queue })
  })
  after(() => s.stop())

  async function send(rcpts: readonly string[]): Promise<string[]> {
    handed.length = 0
    queue.items.clear()
    const c = s.server.inject('mx', { ip: '192.0.2.9', port: 1 })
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
    }))

  it("queues a delivery lane with its lane and key, never a hop; its owner's queue hook doesn't run", async () => {
    const out = await send(['u@vault.test', 'v@vault.test', 'me@example.com'])
    assert.match(out.at(-1) as string, /^250 2\.0\.0 Message Queued/)
    assert.deepEqual(queued(), [
      { rcpts: ['u@vault.test', 'v@vault.test'], class: 'remote', lane: 'vault', laneKey: 'shard-1' },
      { rcpts: ['me@example.com'], class: 'local', lane: undefined, laneKey: undefined },
    ])
    assert.deepEqual(handed, [])
  })

  it('drops a recipient accepted into the discard lane; the others are delivered', async () => {
    assert.match((await send(['drop@example.com', 'me@example.com'])).at(-1) as string, /^250 /)
    assert.deepEqual(
      queued().map((q) => q.rcpts),
      [['me@example.com']],
    )
    assert.match((await send(['drop@example.com'])).at(-1) as string, /^250 /)
    assert.deepEqual(queued(), [])
  })

  it('defers a recipient named into a lane no plugin owns', async () => {
    const out = await send(['odd@example.com', 'me@example.com'])
    assert.match(out[0] as string, /^450 4\.3\.0 Local error with this recipient, try later/)
  })

  it("an accept's targets are each checked by the rcpt hooks and put in their own lanes", async () => {
    const out = await send(['team@example.com'])
    assert.match(out[0] as string, /^250 .*<team@example\.com>/)
    assert.deepEqual(queued(), [
      { rcpts: ['u@vault.test'], class: 'remote', lane: 'vault', laneKey: 'shard-1' },
      { rcpts: ['me@example.com'], class: 'local', lane: undefined, laneKey: undefined },
    ])
  })

  it('an exclusive lane takes the whole message in the session', async () => {
    const out = await send(['y@fwd.test', 'me@example.com'])
    assert.match(out.at(-1) as string, /^250 2\.0\.0 forwarded/)
    assert.deepEqual(handed, [{ plugin: 'relayer', rcpts: ['y@fwd.test', 'me@example.com'] }])
    assert.deepEqual(queued(), [])
  })
})

describe('Lanes', () => {
  it("names a lane after its owner; core owns discard and outbound; a plugin can't take core's", () => {
    const lanes = new Lanes([
      { name: 'a', lane: {} },
      { name: 'a', lane: {} },
      { name: 'b', lane: { exclusive: true } },
      { name: 'c' },
    ])
    assert.deepEqual(lanes.get('a'), { name: 'a', kind: 'delivery', owner: 'a' })
    assert.deepEqual(lanes.get('b'), { name: 'b', kind: 'exclusive', owner: 'b' })
    assert.equal(lanes.owns('c'), false)
    assert.deepEqual(lanes.get('outbound'), { name: 'outbound', kind: 'outbound', owner: null })
    assert.equal(lanes.get('discard')?.kind, 'discard')
    assert.throws(() => new Lanes([{ name: 'discard', lane: {} }]), /plugin discard names a lane of core/)
  })

  it('a server with a plugin owning a lane of core does not boot', async () => {
    const one = definePlugin({ name: 'outbound', lane: {}, hooks: {} })
    await assert.rejects(
      createServer({
        config: { plugins: ['outbound'], smtp: { main: {} }, http: { main: { enabled: false } }, me: 'mx.test' },
        plugins: [one],
        log: { sinks: [recordSink()] },
      }),
      /plugin outbound names a lane of core/,
    )
  })
})

describe('scopeHooks', () => {
  const plugin = (name: string, lane?: object) =>
    ({
      binding: { plugin: name, position: 0 },
      definition: {
        kind: 'plugin',
        name,
        ...(lane && { lane }),
        hooks: { get_mx: () => [name], queue: () => ({ id: name }), rcpt: () => {} },
      },
      config: {},
    }) as never
  const plugins = [
    plugin('owner', {}),
    plugin('other'),
    { ...(plugin('none') as object), definition: { kind: 'plugin', name: 'none' } },
  ]
  const lanes = new Lanes(plugins.map((p) => (p as { definition: never }).definition))
  const scoped = scopeHooks(plugins as never, lanes)
  const hooks = (i: number) =>
    ((scoped[i] as { definition: unknown }).definition as { hooks: Record<string, (ctx: unknown) => unknown> }).hooks

  it('runs get_mx of a laned item only for its owner, and of other items only for plugins that own no lane', () => {
    assert.equal(scoped[2], plugins[2])
    const ask = (lane?: string) =>
      [0, 1].map((i) => hooks(i).get_mx?.({ delivery: { item: { destination: lane === undefined ? {} : { lane } } } }))
    assert.deepEqual(ask(), [undefined, ['other']])
    assert.deepEqual(ask('outbound'), [undefined, ['other']])
    assert.deepEqual(ask('owner'), [['owner'], undefined])
    assert.deepEqual(ask('gone'), [undefined, undefined])
    assert.equal(scoped[0]?.config, (plugins[0] as unknown as { config: unknown }).config)
  })

  it("runs a lane owner's queue hook only for its own exclusive share", async () => {
    const txn = {}
    assert.equal(hooks(0).queue?.({ txn }), undefined)
    assert.deepEqual(hooks(1).queue?.({ txn }), { id: 'other' })
    assert.deepEqual(await withExclusiveShare(txn, 'owner', async () => hooks(0).queue?.({ txn })), { id: 'owner' })
    assert.equal(hooks(0).queue?.({ txn }), undefined)
  })
})
