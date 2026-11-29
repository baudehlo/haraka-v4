import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import net from 'node:net'
import { after, before, describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { docker, runDetached } from '../../../conformance/lib/docker.ts'
import { createRedisKv, type RedisKv, type RedisKvOptions, redisEndpoint } from '../src/redis-kv.ts'
import { createBanService } from '../src/service.ts'
import { capturedLog } from './support.ts'

const PASSWORD = 'haraka-ban-test'
const name = `haraka-v4-s-auth-valkey-${randomBytes(4).toString('hex')}`
let port = 0
let stop: (() => Promise<void>) | undefined

/** binds `server` to a free port in 24300–24399 (the range this worktree may use) */
async function listenInRange(server: net.Server): Promise<number> {
  for (let p = 24300 + Math.floor(Math.random() * 100), i = 0; i < 100; i++, p = 24300 + ((p - 24300 + 1) % 100)) {
    const ok = await new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false))
      server.listen(p, '127.0.0.1', () => resolve(true))
    })
    if (ok) return p
  }
  throw new Error('no free port in 24300–24399')
}

async function freePort(): Promise<number> {
  const server = net.createServer()
  const p = await listenInRange(server)
  await new Promise((resolve) => server.close(resolve))
  return p
}

async function valkeyCli(...args: string[]): Promise<string> {
  return (await docker(['exec', name, 'valkey-cli', '-a', PASSWORD, '--no-auth-warning', ...args])).trim()
}

async function ready(): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if ((await valkeyCli('ping').catch(() => '')) === 'PONG') return
    await sleep(100)
  }
  throw new Error('valkey did not start')
}

before(async () => {
  for (let attempt = 0; stop === undefined; attempt++) {
    port = await freePort()
    const args = ['-p', `127.0.0.1:${port}:6379`, 'valkey/valkey:latest', 'valkey-server', '--requirepass', PASSWORD]
    try {
      stop = (await runDetached(name, [...args, '--save', '', '--appendonly', 'no'])).stop
    } catch (err) {
      if (attempt === 5) throw err
    }
  }
  await ready()
})

after(async () => stop?.())

const open: RedisKv[] = []
function connect(extra: Partial<RedisKvOptions> = {}) {
  const { log, capture } = capturedLog()
  const kv = createRedisKv({ port, password: PASSWORD, log, retryMs: 20, maxRetryMs: 200, ...extra })
  open.push(kv)
  return { kv, capture }
}
after(async () => {
  for (const kv of open) await kv.close()
})

const until = async (check: () => Promise<boolean>, what: string) => {
  for (let i = 0; i < 500; i++) {
    if (await check().catch(() => false)) return
    await sleep(20)
  }
  throw new Error(`timed out waiting for ${what}`)
}

describe('redis kv against Valkey', () => {
  test('get, set with EX, delete', async () => {
    const { kv } = connect()
    assert.equal(await kv.get('t:missing'), null)
    await kv.set('t:a', 'é one')
    assert.equal(await kv.get('t:a'), 'é one')
    assert.equal(await valkeyCli('TTL', 't:a'), '-1')
    await kv.set('t:b', 'x', 100)
    assert.ok(Number(await valkeyCli('TTL', 't:b')) > 98)
    await kv.set('t:c', 'x', 0.2)
    assert.equal(await valkeyCli('TTL', 't:c'), '1')
    assert.equal(await kv.delete('t:a'), true)
    assert.equal(await kv.delete('t:a'), false)
  })

  test('incr sets the TTL only on a new key', async () => {
    const { kv } = connect()
    assert.equal(await kv.incr('t:n'), 1)
    assert.equal(await kv.incr('t:n', 4), 5)
    assert.equal(await valkeyCli('TTL', 't:n'), '-1')
    assert.equal(await kv.incr('t:w', 1, 100), 1)
    assert.ok(Number(await valkeyCli('TTL', 't:w')) > 98)
    await valkeyCli('EXPIRE', 't:w', '500')
    assert.equal(await kv.incr('t:w', 1, 100), 2)
    assert.ok(Number(await valkeyCli('TTL', 't:w')) > 400)
  })

  test('a command error is KV_COMMAND and the connection stays usable', async () => {
    const { kv } = connect()
    await kv.set('t:s', 'text')
    await assert.rejects(kv.incr('t:s', 1, undefined, new AbortController().signal), {
      code: 'KV_COMMAND',
      temporary: false,
    })
    assert.equal(await kv.get('t:s'), 'text')
  })

  test('a value larger than one socket read', async () => {
    const { kv } = connect()
    const big = 'x'.repeat(2 ** 20)
    await kv.set('t:big', big)
    assert.equal(await kv.get('t:big'), big)
  })

  test('pipelined commands keep their order', async () => {
    const { kv } = connect()
    const counts = await Promise.all(Array.from({ length: 1000 }, () => kv.incr('t:pipe', 1, 60)))
    assert.deepEqual(
      counts,
      Array.from({ length: 1000 }, (_, i) => i + 1),
    )
  })

  test('SELECT from the url path; AUTH from the url', async () => {
    const { log } = capturedLog()
    const kv = createRedisKv({ url: `redis://default:${PASSWORD}@127.0.0.1:${port}/3`, log })
    open.push(kv)
    await kv.set('t:db', 'three')
    assert.equal(await valkeyCli('-n', '3', 'GET', 't:db'), 'three')
    assert.equal(await valkeyCli('GET', 't:db'), '')
    const { kv: db2 } = connect({ db: 2 })
    assert.equal(await db2.get('t:db'), null)
  })

  test('a wrong password: commands fail KV_UNAVAILABLE and the handshake error is logged', async () => {
    const { kv, capture } = connect({ password: 'wrong' })
    await assert.rejects(kv.get('t:a'), { code: 'KV_UNAVAILABLE', temporary: true })
    assert.ok(capture.lines.some((l) => l.includes('redis kv: handshake with') && l.includes('WRONGPASS')))
  })

  test('an aborted signal rejects before and during a command', async () => {
    const { kv } = connect()
    await assert.rejects(kv.get('t:a', AbortSignal.abort(new Error('early'))), /early/)
    assert.equal(await kv.get('t:missing', new AbortController().signal), null)
    const ac = new AbortController()
    const pending = kv.get('t:a', ac.signal)
    ac.abort(new Error('late'))
    await assert.rejects(pending, /late/)
    assert.equal(await kv.get('t:missing'), null)
  })

  test('two services on one Valkey share bans and counts', async () => {
    const { log, capture } = capturedLog()
    const a = createBanService({ kv: connect().kv, log, config: { main: { key_prefix: `${name}:` } } })
    const b = createBanService({ kv: connect().kv, log, config: { main: { key_prefix: `${name}:` } } })
    const event = { ip: '2001:db8:7::1', username: 'dave', protocol: 'imap', reason: 'bad password', at: Date.now() }
    await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).record(event)))
    assert.equal((await b.isBanned('2001:db8:7::ffff')).banned, true)
    assert.deepEqual(
      (await a.list()).map((e) => e.target),
      ['2001:db8:7::/64'],
    )
    assert.equal(capture.lines.filter((l) => l.includes('ban: banned')).length, 1)
    assert.ok(Number(await valkeyCli('TTL', `${name}:ip:2001:db8:7::/64`)) > 890)
    assert.equal(await a.unban('2001:db8:7::/64'), true)
    assert.equal((await b.isBanned('2001:db8:7::1')).banned, false)
  })

  test('reconnects after a restart; commands while it is down fail at once', async () => {
    const { kv, capture } = connect()
    await kv.set('t:r', 'before')
    await docker(['stop', name])
    await assert.rejects(kv.get('t:r'), { code: 'KV_UNAVAILABLE' })
    await docker(['start', name])
    await ready()
    await until(async () => (await kv.get('t:r')) === null, 'reconnect')
    assert.ok(capture.lines.some((l) => /\[WARN\] \[worker:0\] \[ban\] redis kv: connection to .* lost/.test(l)))
    assert.ok(capture.lines.filter((l) => l.includes('redis kv: connected to')).length >= 2)
  })

  test('close sends QUIT after the commands in flight; later commands fail', async () => {
    const { kv } = connect()
    assert.equal(await kv.get('t:q'), null)
    const pending = kv.set('t:q', 'last')
    await kv.close()
    await pending
    assert.equal(await valkeyCli('GET', 't:q'), 'last')
    await assert.rejects(kv.get('t:q'), { code: 'KV_UNAVAILABLE' })
    await kv.close()
  })
})

describe('redis kv against other servers', () => {
  test('nothing listening: KV_UNAVAILABLE, retries back off, close stops them', async () => {
    const dead = await freePort()
    const { kv, capture } = connect({ port: dead, password: undefined })
    await assert.rejects(kv.get('a'), { code: 'KV_UNAVAILABLE', temporary: true })
    await assert.rejects(kv.get('a'), { code: 'KV_UNAVAILABLE', message: /unreachable/ })
    await until(async () => capture.lines.filter((l) => l.includes('ECONNREFUSED')).length >= 3, 'retries')
    await kv.close()
    const retries = capture.lines.length
    await sleep(300)
    assert.equal(capture.lines.length, retries)
  })

  /** a TCP server that answers each chunk with `reply(chunk)` */
  async function fakeServer(reply: (chunk: string) => string | undefined) {
    const sockets = new Set<net.Socket>()
    const server = net.createServer((s) => {
      sockets.add(s)
      s.on('data', (chunk) => {
        const out = reply(chunk.toString())
        if (out !== undefined) s.write(out)
      })
    })
    const p = await listenInRange(server)
    return {
      port: p,
      close: () => {
        for (const s of sockets) s.destroy()
        return new Promise((resolve) => server.close(resolve))
      },
    }
  }

  test('a protocol violation drops the connection', async () => {
    const server = await fakeServer(() => '?garbage\r\n')
    const { kv, capture } = connect({ port: server.port, password: undefined })
    await assert.rejects(kv.get('a'), { code: 'KV_UNAVAILABLE' })
    assert.ok(capture.lines.some((l) => l.includes('redis kv: protocol error')))
    await kv.close()
    await server.close()
  })

  test('an unrequested reply drops the connection', async () => {
    const server = await fakeServer(() => '+OK\r\n+OK\r\n')
    const { kv, capture } = connect({ port: server.port, password: undefined })
    assert.equal(await kv.get('a').catch((err: Error) => err.message), 'OK')
    await until(async () => capture.lines.some((l) => l.includes('redis kv: unexpected reply')), 'drop')
    await kv.close()
    await server.close()
  })

  test('close while the handshake is pending', async () => {
    const server = await fakeServer(() => undefined)
    const { kv } = connect({ port: server.port })
    const pending = kv.get('a')
    const ac = new AbortController()
    const abandoned = assert.rejects(kv.get('b', ac.signal), /gone/)
    await sleep(50)
    ac.abort(new Error('gone'))
    await kv.close()
    await assert.rejects(pending, { code: 'KV_UNAVAILABLE' })
    await abandoned
    await server.close()
  })
})

test('redisEndpoint: url wins, defaults otherwise', () => {
  assert.deepEqual(redisEndpoint({}), {
    host: '127.0.0.1',
    port: 6379,
    username: undefined,
    password: undefined,
    db: undefined,
  })
  assert.deepEqual(redisEndpoint({ url: 'redis://us%40r:p%3Ass@kv.example:7000/5', host: 'x', db: 1 }), {
    host: 'kv.example',
    port: 7000,
    username: 'us@r',
    password: 'p:ss',
    db: 5,
  })
  assert.deepEqual(redisEndpoint({ host: 'h', port: 1, username: 'u', password: 'p', db: 2 }), {
    host: 'h',
    port: 1,
    username: 'u',
    password: 'p',
    db: 2,
  })
})
