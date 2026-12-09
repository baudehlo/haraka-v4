import assert from 'node:assert/strict'
import net from 'node:net'
import { after, describe, it } from 'node:test'
import { createRedisClient, RespError } from '../src/index.ts'
import { lazyValkey } from '../../../../conformance/lib/valkey.ts'

const container = lazyValkey('haraka-v4-t2s-valkey-client')
const valkey = () => container.get()
after(() => container.stop())

/** A server that answers each connection with `reply`; returns its port, the connections, and `stop`. */
async function fakeServer(reply: string) {
  const sockets: net.Socket[] = []
  const server = net.createServer((socket) => {
    sockets.push(socket)
    socket.on('data', () => socket.write(reply))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as net.AddressInfo).port,
    sockets,
    stop: async () => {
      for (const s of sockets) s.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

describe('redis client', () => {
  it('sends commands and matches their replies in order, pipelined', async () => {
    const { port, password } = await valkey()
    const c = createRedisClient({ url: `redis://default:${password}@127.0.0.1:${port}` })
    try {
      const replies = await Promise.all([
        c.command(['SET', 'client:a', 'é']),
        c.command(['GET', 'client:a']),
        c.command(['INCR', 'client:n']),
        c.command(['GET', 'client:missing']),
        c.command(['EVAL', "return {1, 'x'}", '0']),
      ])
      assert.deepEqual(replies, ['OK', 'é', 1, null, [1, 'x']])
      await assert.rejects(c.command(['NOSUCHCOMMAND']), (err: Error) => err instanceof RespError)
      assert.equal(await c.command(['GET', 'client:a']), 'é')
    } finally {
      await c.close()
    }
  })

  it('selects the database of the URL; a refused SELECT fails the commands behind it', async () => {
    const { port, password } = await valkey()
    const one = createRedisClient({ url: `redis://:${password}@127.0.0.1:${port}/1` })
    const zero = createRedisClient({ port, password })
    try {
      await one.command(['SET', 'client:db', 'one'])
      assert.equal(await zero.command(['GET', 'client:db']), null)
      assert.equal(await one.command(['GET', 'client:db']), 'one')
    } finally {
      await Promise.all([one.close(), zero.close()])
    }
    const bad = createRedisClient({ port, password, db: 99_999 })
    await assert.rejects(bad.command(['PING']), /DB index is out of range/)
    await bad.close()
  })

  it('fails every command on a wrong password with the AUTH error; without one, with NOAUTH', async () => {
    const { port } = await valkey()
    const wrong = createRedisClient({ port, password: 'wrong' })
    await assert.rejects(wrong.command(['PING']), /WRONGPASS|invalid username-password/)
    await wrong.close()
    const none = createRedisClient({ port })
    await assert.rejects(none.command(['PING']), /NOAUTH/)
    await none.close()
  })

  it('reconnects on the next command after the server drops the connection', async () => {
    const { port, password } = await valkey()
    const c = createRedisClient({ port, password })
    const killer = createRedisClient({ port, password })
    try {
      const id = await c.command(['CLIENT', 'ID'])
      assert.equal(await killer.command(['CLIENT', 'KILL', 'ID', String(id)]), 1)
      // a command sent before the close arrives fails with the connection; the next one reconnects
      const next = await c.command(['CLIENT', 'ID']).catch(() => c.command(['CLIENT', 'ID']))
      assert.notEqual(next, id)
    } finally {
      await Promise.all([c.close(), killer.close()])
    }
  })

  it('rejects commands when the server is unreachable, or the client closed', async () => {
    const c = createRedisClient({ host: '127.0.0.1', port: 1 })
    await assert.rejects(c.command(['PING']), /ECONNREFUSED/)
    await assert.rejects(c.command(['PING']), /ECONNREFUSED/)
    await c.close()
    await c.close()
    await assert.rejects(c.command(['PING']), /redis client closed/)
  })

  it('drops the connection on a protocol violation, failing its commands', async () => {
    const server = await fakeServer('?garbage\r\n')
    const c = createRedisClient({ port: server.port })
    try {
      await assert.rejects(c.command(['PING']), /unexpected type byte/)
      await assert.rejects(c.command(['PING']), /unexpected type byte/)
      assert.equal(server.sockets.length, 2)
    } finally {
      await c.close()
      await server.stop()
    }
  })
})
