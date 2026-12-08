// biome-ignore-all lint/suspicious/noExplicitAny: v3 notes and plugin records are untyped
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, describe, it } from 'node:test'
import { createServer, type Server } from 'haraka'
import { memoryQueue, recordSink } from './support.ts'

/**
 * haraka/Haraka#3709's test/lanes.js scenarios, run through unmodified v3 plugins: each plugin records what it saw in
 * `globalThis.lanes.seen` and answers from `globalThis.lanes.answers` (`<plugin>:<hook>` → `[verdict, msg]`), else as
 * its kind does.
 */
const PLUGINS: Record<string, string> = {
  'test_aliases.js': `
const aliases = {
  'tap@example.com': ['a@example.com', 'b@fwd.test'],
  'pair@example.com': ['a@example.com', 'c@example.com'],
}
exports.hook_rcpt = function (next, connection, [r]) {
  const targets = aliases[r.address]
  if (!targets) return next()
  // the class of the client's recipient, as a plugin that requires @haraka/email-address would build them
  next(OK, targets.map((t) => new r.constructor('<' + t + '>')))
}
`,
  'relay_ip.js': `
exports.hook_connect = function (next, connection) {
  if (connection.remote.ip === '192.0.2.77') connection.relaying = true
  next()
}
`,
  'lane_namer.js': `
exports.hook_rcpt = function (next, connection, [r]) {
  if (r.host === 'drop.test') return next(OK, { lane: 'discard' })
  if (r.host === 'gone.test') return next(OK, { lane: 'gone' })
  if (r.host === 'bounce.test') return next(OK, { lane: 'bounce' })
  if (r.host === 'out.test') return next(OK, { lane: 'outbound' })
  if (r.host === 'keyed.test') return next(OK, { key: 'k' })
  if (r.host === 'named.test') return next(OK, { lane: 'dovecot', key: 'n' })
  if (r.user === 'wants') connection.transaction.notes.set('queue.wants', 'lmtp')
  next()
}
`,
  'lane_spy.js': `
exports.hook_data = function (next, connection) {
  globalThis.lanes.rcpts = connection.transaction.rcpt_to.map((r) => [r.address, r.lane, r.lane_key])
  next()
}
exports.hook_queue = function (next, connection) {
  const txn = connection.transaction
  globalThis.lanes.queueSaw.push([txn.rcpt_to.map((r) => r.address).join(','), txn.notes.get('queue.wants')])
  next()
}
`,
  'dovecot.js': `
exports.register = function () { this.register_lane() }
exports.hook_rcpt = function (next, connection, [r]) {
  if (r.host !== 'example.com') return next()
  next(OK, r.user.startsWith('k') ? { key: r.user.replace(/-.*/, '') } : undefined)
}
exports.hook_get_mx = record('dovecot', 'get_mx', [OK, 'lmtp.local'])
`,
  'fwd.js': `
exports.register = function () { this.register_lane({ exclusive: true }) }
exports.hook_rcpt = function (next, connection, [r]) {
  next(r.host === 'fwd.test' ? OK : undefined)
}
exports.hook_get_mx = record('fwd', 'get_mx', [OK, 'fwd.local'])
exports.hook_queue = record('fwd', 'queue', [OK, 'forwarded as ABC'])
exports.hook_queue_outbound = record('fwd', 'queue_outbound', [OK, 'forwarded as DEF'])
`,
  'check_cont.js': `
exports.hook_queue = record('check_cont', 'queue', [CONT])
exports.hook_queue_outbound = record('check_cont', 'queue_outbound', [CONT])
exports.hook_get_mx = record('check_cont', 'get_mx', [CONT])
`,
  'sink_queue.js': `
exports.hook_queue = record('sink_queue', 'queue', [OK, 'sink queued'])
`,
}

// every plugin file gets the recorder; v3 constants are the plugin's globals
const RECORD = `
function record(name, hook, fallback) {
  return function (next, target) {
    const rcpts = hook === 'get_mx' ? target.todo.rcpt_to : target.transaction.rcpt_to
    const key = hook === 'get_mx' ? ' ' + (target.todo.lane ?? '-') + '/' + (target.todo.lane_key ?? '-') : ''
    globalThis.lanes.seen.push(name + ':' + hook + key + ' ' + rcpts.map((r) => r.address).join(','))
    const answer = globalThis.lanes.answers[name + ':' + hook] ?? fallback
    if (answer === 'hang') return
    const verdict = { OK, DENY, DENYSOFT, CONT }[answer[0]] ?? answer[0]
    next(verdict, answer[1])
  }
}
`

interface Lanes {
  seen: string[]
  answers: Record<string, unknown>
  rcpts: [string, string | undefined, unknown][]
  queueSaw: [string, unknown][]
}
const lanes = () => (globalThis as unknown as { lanes: Lanes }).lanes

describe('recipient lanes from v3 plugins (haraka/Haraka#3709)', () => {
  let root: string
  let server: Server
  const queue = memoryQueue()
  const log = recordSink()

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-lanes-v3-'))
    const cfg = path.join(root, 'config')
    fs.mkdirSync(cfg)
    fs.mkdirSync(path.join(root, 'plugins'))
    for (const [f, text] of Object.entries(PLUGINS)) fs.writeFileSync(path.join(root, 'plugins', f), RECORD + text)
    fs.writeFileSync(
      path.join(cfg, 'plugins'),
      'relay_ip\ntest_aliases\nlane_namer\nlane_spy\ncheck_cont\ndovecot\nfwd\nsink_queue\n',
    )
    fs.writeFileSync(path.join(cfg, 'me'), 'mx.test\n')
    fs.writeFileSync(path.join(cfg, 'http.ini'), '[main]\nenabled=false\n')
    fs.writeFileSync(path.join(cfg, 'services'), 'smtp\n')
    fs.writeFileSync(
      path.join(cfg, 'smtp.ini'),
      '[main]\nnodes=0\nhost_list=example.com,local.test\n[listener:mx]\nhost=127.0.0.1\nport=0\ntls=none\n',
    )
    process.env.HARAKA = root
    server = await createServer({ config: { dir: cfg, watch: false }, queue, log: { sinks: [log] } })
    await server.listen()
  })
  after(async () => {
    await server.close()
    delete process.env.HARAKA
    delete (globalThis as { lanes?: unknown }).lanes
    fs.rmSync(root, { recursive: true, force: true })
  })
  beforeEach(() => {
    ;(globalThis as unknown as { lanes: Lanes }).lanes = { seen: [], answers: {}, rcpts: [], queueSaw: [] }
    queue.items.clear()
  })

  /** One transaction: the reply to each RCPT, DATA and the end of DATA. */
  async function send(rcpts: readonly string[], ip = '192.0.2.9'): Promise<string[]> {
    const c = server.inject('mx', { ip, port: 1 })
    const out: string[] = [(await c.read()).toString()]
    for (const l of ['EHLO x', 'MAIL FROM:<from@example.org>', ...rcpts.map((r) => `RCPT TO:<${r}>`), 'DATA']) {
      c.write(`${l}\r\n`)
      out.push((await c.read()).toString().trimEnd())
    }
    if (out.at(-1)?.startsWith('354')) {
      c.write('Subject: lanes\r\n\r\nbody\r\n.\r\n')
      out.push((await c.read()).toString().trimEnd())
    }
    await c.end()
    return out.slice(3)
  }
  const codes = (out: readonly string[]) => out.map((l) => l.slice(0, 3))
  const lanesOf = () => lanes().rcpts.map(([a, lane]) => [a, lane])
  const queued = () =>
    [...queue.items.values()].map(({ item }) => ({
      rcpts: item.rcpts.map((r) => r.address.address).join(','),
      lane: item.destination.lane,
      key: item.destination.laneKey,
    }))

  describe('at RCPT', () => {
    it('records the lane of the plugin that answered OK, and the key it named', async () => {
      assert.deepEqual(codes(await send(['a@example.com', 'k1@example.com'])), ['250', '250', '354', '250'])
      assert.deepEqual(lanes().rcpts, [
        ['a@example.com', 'dovecot', undefined],
        ['k1@example.com', 'dovecot', 'k1'],
      ])
    })

    it('takes the lane from the OK answer, which is no reply text', async () => {
      const out = await send(['x@drop.test', 'y@named.test'])
      assert.match(out[0] as string, /^250 .*x@drop\.test/)
      assert.doesNotMatch(out[0] as string, /object|discard/)
      assert.deepEqual(lanes().rcpts, [
        ['x@drop.test', 'discard', undefined],
        ['y@named.test', 'dovecot', 'n'],
      ])
    })

    it('defers a recipient named into a lane nobody owns, without naming the lane', async () => {
      const out = await send(['x@gone.test', 'y@bounce.test', 'a@example.com'])
      assert.deepEqual(codes(out), ['450', '450', '250', '354', '250'])
      assert.doesNotMatch(out[0] as string, /lane|gone/)
      assert.deepEqual(lanesOf(), [['a@example.com', 'dovecot']])
      assert.match(log.text(), /lane gone is not available/)
    })

    it('ignores a key from a plugin that names and owns no lane, with a warning', async () => {
      assert.deepEqual(codes(await send(['x@keyed.test'])), ['250', '354', '250'])
      assert.deepEqual(lanes().rcpts, [['x@keyed.test', undefined, undefined]])
      assert.match(log.text(), /lane_namer: ignored key for <x@keyed\.test>: name a lane, or register one/)
    })

    it('sets no lane when a relaying client is accepted by default', async () => {
      assert.deepEqual(codes(await send(['x@example.net'], '192.0.2.77')), ['250', '354', '250'])
      assert.deepEqual(lanesOf(), [['x@example.net', undefined]])
    })

    it('accepts a recipient beside an exclusive lane', async () => {
      assert.deepEqual(codes(await send(['f@fwd.test', 'a@example.com'])), ['250', '250', '354', '250'])
      assert.deepEqual(lanesOf(), [
        ['f@fwd.test', 'fwd'],
        ['a@example.com', 'dovecot'],
      ])
    })

    it('puts each alias target in the lane of the plugin that accepts it', async () => {
      assert.deepEqual(codes(await send(['pair@example.com'])), ['250', '354', '250'])
      assert.deepEqual(lanesOf(), [
        ['a@example.com', 'dovecot'],
        ['c@example.com', 'dovecot'],
      ])
    })

    it('accepts alias targets in an exclusive lane and another lane', async () => {
      assert.deepEqual(codes(await send(['tap@example.com'])), ['250', '354', '250'])
      assert.deepEqual(lanesOf(), [
        ['a@example.com', 'dovecot'],
        ['b@fwd.test', 'fwd'],
      ])
    })
  })

  describe('the queue step', () => {
    it('runs the queue hooks of plugins that own no lane, as before, when no recipient has a lane', async () => {
      const out = await send(['u@local.test'])
      assert.match(out.at(-1) as string, /^250 .*sink queued/)
      assert.deepEqual(lanes().seen, ['check_cont:queue u@local.test', 'sink_queue:queue u@local.test'])
      assert.deepEqual(queued(), [])
    })

    it('hands each share its own recipients', async () => {
      assert.equal(codes(await send(['a@example.com', 'c@drop.test', 'u@local.test'])).at(-1), '250')
      assert.deepEqual(lanes().seen, [
        'dovecot:get_mx dovecot/- a@example.com',
        'check_cont:queue u@local.test',
        'sink_queue:queue u@local.test',
      ])
      assert.deepEqual(queued(), [{ rcpts: 'a@example.com', lane: 'dovecot', key: undefined }])
    })

    it('queue.wants still applies to the recipients without a lane, as a note on the whole message', async () => {
      assert.equal(codes(await send(['k7@example.com', 'wants@local.test'])).at(-1), '250')
      assert.deepEqual(lanes().queueSaw, [['wants@local.test', 'lmtp']])
      assert.deepEqual(queued(), [{ rcpts: 'k7@example.com', lane: 'dovecot', key: 'k7' }])
    })

    it('sends relayed recipients that no queue_outbound hook takes to outbound', async () => {
      assert.equal(codes(await send(['a@example.com', 'd@example.net'], '192.0.2.77')).at(-1), '250')
      assert.deepEqual(queued(), [
        { rcpts: 'a@example.com', lane: 'dovecot', key: undefined },
        { rcpts: 'd@example.net', lane: undefined, key: undefined },
      ])
    })

    it('queues the outbound lane like a relayed recipient, without asking for its route', async () => {
      assert.equal(codes(await send(['x@out.test', 'u@local.test'])).at(-1), '250')
      assert.ok(!lanes().seen.some((s) => s.includes('get_mx')))
      assert.deepEqual(queued(), [{ rcpts: 'x@out.test', lane: 'outbound', key: undefined }])
    })

    it('routes and queues an exclusive lane that shares the message', async () => {
      assert.equal(codes(await send(['a@fwd.test', 'b@example.com'])).at(-1), '250')
      assert.deepEqual(lanes().seen, ['fwd:get_mx fwd/- a@fwd.test', 'dovecot:get_mx dovecot/- b@example.com'])
      assert.deepEqual(queued(), [
        { rcpts: 'a@fwd.test', lane: 'fwd', key: undefined },
        { rcpts: 'b@example.com', lane: 'dovecot', key: undefined },
      ])
    })

    it("runs the checks and the owner's queue hook for an exclusive lane, with every recipient, and replies with the owner's text", async () => {
      const out = await send(['a@fwd.test', 'u@local.test', 'x@drop.test'])
      assert.deepEqual(lanes().seen, ['check_cont:queue a@fwd.test,u@local.test', 'fwd:queue a@fwd.test,u@local.test'])
      assert.deepEqual(queued(), [])
      assert.match(out.at(-1) as string, /^250 .*forwarded as ABC/)
    })

    it("runs the checks and the owner's queue_outbound for a relayed exclusive lane", async () => {
      assert.match((await send(['a@fwd.test'], '192.0.2.77')).at(-1) as string, /^250 .*forwarded as DEF/)
      assert.deepEqual(lanes().seen, ['check_cont:queue_outbound a@fwd.test', 'fwd:queue_outbound a@fwd.test'])
    })

    it("sends a relayed exclusive lane its owner's queue_outbound doesn't take to outbound", async () => {
      lanes().answers['fwd:queue_outbound'] = ['CONT']
      assert.equal(codes(await send(['a@fwd.test', 'd@example.net'], '192.0.2.77')).at(-1), '250')
      assert.deepEqual(lanes().seen.slice(-1), ['fwd:get_mx fwd/- a@fwd.test'])
      assert.deepEqual(queued(), [
        { rcpts: 'a@fwd.test', lane: 'fwd', key: undefined },
        { rcpts: 'd@example.net', lane: undefined, key: undefined },
      ])
    })

    it('defers a relayed exclusive lane its owner neither takes nor routes', async () => {
      lanes().answers['fwd:queue_outbound'] = ['CONT']
      lanes().answers['fwd:get_mx'] = ['CONT']
      assert.match((await send(['a@fwd.test'], '192.0.2.77')).at(-1) as string, /^451 /)
      assert.deepEqual(queued(), [])
    })

    it('defers an inbound exclusive lane that no queue hook takes', async () => {
      lanes().answers['fwd:queue'] = ['CONT']
      lanes().answers['sink_queue:queue'] = ['CONT']
      assert.match((await send(['a@fwd.test'])).at(-1) as string, /^451 /)
      assert.deepEqual(queued(), [])
    })

    it('replies with the first share that fails, and stops there', async () => {
      const enqueue = queue.enqueue
      queue.enqueue = async () => {
        throw new Error('disk full')
      }
      try {
        assert.match((await send(['a@example.com', 'u@local.test'])).at(-1) as string, /^451 /)
      } finally {
        queue.enqueue = enqueue
      }
      assert.ok(!lanes().seen.some((s) => s.includes(':queue')))
    })

    it('bounces the recipients of a share that fails after another took the message, and replies 250', async () => {
      lanes().answers['sink_queue:queue'] = ['DENYSOFT', 'sink failed']
      assert.equal(codes(await send(['a@example.com', 'u@local.test'])).at(-1), '250')
      assert.deepEqual(queued(), [
        { rcpts: 'a@example.com', lane: 'dovecot', key: undefined },
        { rcpts: 'u@local.test', lane: 'bounce', key: 'sink failed' },
      ])
    })

    it('refuses a share a queue hook denies after another took the message, without a bounce', async () => {
      lanes().answers['sink_queue:queue'] = ['DENY', 'spam']
      const reply = (await send(['a@example.com', 'u@local.test'])).at(-1) as string
      assert.match(reply, /^5\d\d .*spam/)
      assert.deepEqual(queued(), [{ rcpts: 'a@example.com', lane: 'dovecot', key: undefined }])
    })

    it("defers a message whose lane its owner can't route, before queueing any share, without naming it", async () => {
      lanes().answers['dovecot:get_mx'] = ['CONT']
      const reply = (await send(['a@example.com', 'u@local.test'])).at(-1) as string
      assert.match(reply, /^451 /)
      assert.doesNotMatch(reply, /dovecot/)
      assert.deepEqual(lanes().seen, ['dovecot:get_mx dovecot/- a@example.com'])
      assert.deepEqual(queued(), [])
      assert.match(log.text(), /lane dovecot has no route for example\.com/)
    })

    it("defers a message whose lane owner's get_mx denies it, before queueing any share", async () => {
      lanes().answers['dovecot:get_mx'] = ['DENY']
      assert.match((await send(['a@example.com', 'u@local.test'])).at(-1) as string, /^451 /)
      assert.deepEqual(queued(), [])
    })

    it('asks the owner once per lane, key and domain', async () => {
      assert.equal(codes(await send(['k1-a@example.com', 'k1-b@example.com', 'k2@example.com'])).at(-1), '250')
      assert.deepEqual(lanes().seen, [
        'dovecot:get_mx dovecot/k1 k1-a@example.com,k1-b@example.com',
        'dovecot:get_mx dovecot/k2 k2@example.com',
      ])
    })
  })
})
