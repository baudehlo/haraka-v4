// biome-ignore-all lint/suspicious/noExplicitAny: v3 notes are untyped
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServer, type Server } from 'haraka'
import { mappedNotes, watchRcptRoute } from '../src/legacy/lanes.ts'
import { memoryQueue, recordSink } from './support.ts'

/**
 * Unmodified v3 plugins on a message whose recipients go different ways (haraka/Haraka#3706): `queue.wants`,
 * `queue.next_hop`, `notes.discard` and a relaying flip written while one recipient is accepted route that recipient.
 */
const PLUGINS: Record<string, string> = {
  'route_v3.js': `
exports.hook_rcpt = function (next, connection, params) {
  const rcpt = params[0]
  const txn = connection.transaction
  if (rcpt.user === 'drop') {
    txn.notes.discard = true
    return next(OK)
  }
  if (rcpt.host === 'mbox.test') {
    txn.notes.set('queue.wants', 'lmtp')
    txn.notes.set('queue.next_hop', 'lmtp://127.0.0.1:2424')
    return next(OK)
  }
  if (rcpt.host === 'remote.test') {
    txn.notes.set('queue.wants', 'outbound')
    return next(OK)
  }
  if (rcpt.host === 'far.test') {
    connection.relaying = true
    return next(OK)
  }
  next()
}
`,
  'record_queue.js': `
globalThis.laneShares = []
const record = (hook) => function (next, connection) {
  const txn = connection.transaction
  globalThis.laneShares.push([hook, txn.rcpt_to.map((r) => r.address), txn.notes.get('queue.wants') ?? null, txn.notes.get('queue.next_hop') ?? null])
  next()
}
exports.hook_queue = record('queue')
exports.hook_queue_outbound = record('queue_outbound')
`,
  'vault_v3.js': `
exports.register = function () { this.register_lane() }
exports.hook_rcpt = function (next, connection, params) {
  if (params[0].host === 'vault.test') return next(OK)
  next()
}
`,
}

describe('recipient lanes from v3 plugins', () => {
  let root: string
  let server: Server
  const queue = memoryQueue()
  const log = recordSink()
  const shares = () => (globalThis as unknown as { laneShares: unknown[] }).laneShares

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-lanes-v3-'))
    const cfg = path.join(root, 'config')
    fs.mkdirSync(cfg)
    fs.mkdirSync(path.join(root, 'plugins'))
    for (const [f, text] of Object.entries(PLUGINS)) fs.writeFileSync(path.join(root, 'plugins', f), text)
    fs.writeFileSync(path.join(cfg, 'plugins'), 'route_v3\nvault_v3\nrecord_queue\nqueue/discard\nqueue/lmtp\n')
    fs.writeFileSync(path.join(cfg, 'me'), 'mx.test\n')
    fs.writeFileSync(path.join(cfg, 'http.ini'), '[main]\nenabled=false\n')
    fs.writeFileSync(path.join(cfg, 'services'), 'smtp\n')
    fs.writeFileSync(path.join(cfg, 'lmtp.ini'), 'host=127.0.0.1\nport=2424\n')
    fs.writeFileSync(
      path.join(cfg, 'smtp.ini'),
      '[main]\nnodes=0\nhost_list=example.com\n[listener:mx]\nhost=127.0.0.1\nport=0\ntls=none\n',
    )
    process.env.HARAKA = root
    server = await createServer({ config: { dir: cfg, watch: false }, queue, log: { sinks: [log] } })
    await server.listen()
  })
  after(async () => {
    await server.close()
    delete process.env.HARAKA
    fs.rmSync(root, { recursive: true, force: true })
  })

  async function send(rcpts: readonly string[]): Promise<string[]> {
    shares().length = 0
    queue.items.clear()
    const c = server.inject('mx', { ip: '192.0.2.9', port: 1 })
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
    return out.slice(3).map((l) => l.slice(0, 3))
  }

  const queued = () =>
    [...queue.items.values()].map(({ item }) => ({
      rcpts: item.rcpts.map((r) => r.address.address),
      transport: item.destination.transport,
      lane: item.destination.lane,
      queue: item.notes.queue,
    }))

  it('notes.discard drops only the recipient it was written for', async () => {
    assert.deepEqual(await send(['drop@example.com', 'me@example.com']), ['250', '250', '354', '250'])
    assert.deepEqual(shares(), [['queue', ['me@example.com'], null, null]])
    assert.deepEqual(
      queued().map((q) => q.rcpts),
      [['me@example.com']],
    )
    // one way: the queue chain runs as in v3, and queue/discard drops the message
    assert.deepEqual(await send(['drop@example.com']), ['250', '354', '250'])
    assert.deepEqual(shares(), [['queue', ['drop@example.com'], null, null]])
    assert.deepEqual(queued(), [])
  })

  it('queue.wants=lmtp with a next_hop routes only its recipient by LMTP; a remote alias target goes outbound', async () => {
    assert.deepEqual(await send(['u@mbox.test', 'friend@remote.test']), ['250', '250', '354', '250'])
    assert.deepEqual(shares(), [
      ['queue', ['u@mbox.test'], 'lmtp', 'lmtp://127.0.0.1:2424'],
      ['queue', ['friend@remote.test'], 'outbound', null],
    ])
    assert.deepEqual(queued(), [
      { rcpts: ['u@mbox.test'], transport: 'lmtp', lane: 'lmtp', queue: undefined },
      { rcpts: ['friend@remote.test'], transport: 'smtp', lane: undefined, queue: { wants: 'outbound' } },
    ])
  })

  it('a next_hop written for one recipient is seen with its share only', async () => {
    assert.deepEqual(await send(['me@example.com', 'u@mbox.test']), ['250', '250', '354', '250'])
    assert.deepEqual(shares(), [
      ['queue', ['me@example.com'], null, null],
      ['queue', ['u@mbox.test'], 'lmtp', 'lmtp://127.0.0.1:2424'],
    ])
  })

  it('every recipient one way: the queue chain gets the message as v3 did', async () => {
    assert.deepEqual(await send(['a@mbox.test', 'b@mbox.test']), ['250', '250', '354', '250'])
    assert.deepEqual(shares(), [['queue', ['a@mbox.test', 'b@mbox.test'], 'lmtp', 'lmtp://127.0.0.1:2424']])
    assert.deepEqual(
      queued().map((q) => [q.rcpts, q.transport]),
      [[['a@mbox.test', 'b@mbox.test'], 'lmtp']],
    )
  })

  it('a relaying flip covers only its recipient: later ones are checked, the share goes to queue_outbound', async () => {
    assert.deepEqual(await send(['x@far.test', 'y@elsewhere.test', 'me@example.com']), [
      '250',
      '550',
      '250',
      '354',
      '250',
    ])
    assert.deepEqual(shares(), [
      ['queue_outbound', ['x@far.test'], null, null],
      ['queue', ['me@example.com'], null, null],
    ])
  })

  it('a v3 plugin that called register_lane() owns a lane', async () => {
    assert.deepEqual(await send(['v@vault.test', 'me@example.com']), ['250', '250', '354', '250'])
    assert.deepEqual(
      queued().map((q) => [q.rcpts, q.lane]),
      [
        [['v@vault.test'], 'vault_v3'],
        // queue/lmtp takes mail with no queue.wants, as in v3: this install's default
        [['me@example.com'], 'lmtp'],
      ],
    )
  })
})

describe('watchRcptRoute', () => {
  it('reads see the notes throughout; untouched keys stay as they were; a deleted note counts as written', () => {
    const legacy = { notes: { queue: { wants: 'lmtp', other: 1 }, discard: true } as Record<string, any>, state: {} }
    const stop = watchRcptRoute(legacy, mappedNotes())
    assert.equal(legacy.notes.queue.wants, 'lmtp')
    delete legacy.notes.discard
    assert.deepEqual(stop(), { discard: false, relay: false })
    assert.deepEqual(JSON.parse(JSON.stringify(legacy.notes)), { queue: { wants: 'lmtp', other: 1 } })
    const fresh = { notes: {} as Record<string, any>, state: {} }
    watchRcptRoute(fresh, mappedNotes())()
    assert.deepEqual(Object.keys(fresh.notes), [])
  })
})
