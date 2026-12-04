import net from 'node:net'
import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { AccountId } from '@haraka/core'
import type { ChangeBeacon } from '@haraka/store'
import { waitFor } from '@haraka/testing'
import { notifierConformance } from '../../../../conformance/store/notifier-kit.ts'
import { createRedisNotifier, isResyncBeacon, redisEndpoint } from '../src/index.ts'
import { startPeer, startValkey, type Valkey } from './support.ts'

let started: Promise<Valkey> | undefined
const valkey = () => {
  started ??= startValkey('haraka-v4-t2s-valkey')
  return started
}
after(async () => (await started)?.stop())

const fast = { minDelayMs: 10, maxDelayMs: 100 }
const alice = 'alice' as AccountId

notifierConformance('redis (valkey)', async () => {
  const { port, password } = await valkey()
  return {
    publisher: createRedisNotifier({ url: `redis://default:${password}@127.0.0.1:${port}`, channelPrefix: 'kit:' }),
    subscriber: createRedisNotifier({ host: '127.0.0.1', port, password, channelPrefix: 'kit:' }),
    destroy: async () => {},
  }
})

describe('redis notifier', () => {
  it('reads the endpoint from a URL or from host/port, with defaults', () => {
    assert.deepEqual(redisEndpoint({ url: 'redis://us%40r:p%3Ass@redis.example:6380/2' }), {
      host: 'redis.example',
      port: 6380,
      username: 'us@r',
      password: 'p:ss',
    })
    assert.deepEqual(redisEndpoint({ url: 'redis://redis.example', password: 'x', username: 'u' }), {
      host: 'redis.example',
      port: 6379,
      username: 'u',
      password: 'x',
    })
    assert.deepEqual(redisEndpoint({}), { host: '127.0.0.1', port: 6379, username: undefined, password: undefined })
  })

  it('reports error replies: a wrong password, a missing one', async () => {
    const { port } = await valkey()
    const errors: Error[] = []
    const wrong = createRedisNotifier({ port, password: 'wrong', onError: (err) => errors.push(err) })
    wrong.subscribe(alice, { type: 'account' }, () => undefined)
    await wrong.publish({ account: alice, mailbox: null, modseq: 1n, types: ['append'] })
    await waitFor(() => errors.length >= 3, 'error replies')
    assert.match(errors.map(String).join('\n'), /WRONGPASS|invalid username-password/)
    await wrong.close()
    const none = createRedisNotifier({ port })
    await none.publish({ account: alice, mailbox: null, modseq: 1n, types: ['append'] })
    await none.close()
  })

  it('drops and retries a connection on a protocol violation', async () => {
    const connections: net.Socket[] = []
    const server = net.createServer((socket) => {
      connections.push(socket)
      socket.write('?garbage\r\n')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const errors: Error[] = []
    const n = createRedisNotifier({
      port: (server.address() as net.AddressInfo).port,
      ...fast,
      onError: (e) => errors.push(e),
    })
    await waitFor(() => connections.length >= 4, 'reconnects')
    assert.match(String(errors[0]), /unexpected type byte/)
    await n.close()
    for (const s of connections) s.destroy()
    await new Promise((resolve) => server.close(resolve))
  })

  it('survives a Redis restart: resubscribes, sends a resync beacon, delivers across processes', async () => {
    const v = await valkey()
    const options = { host: '127.0.0.1', port: v.port, password: v.password, channelPrefix: 'mp:' }
    const subscriber = await startPeer('peer.ts', { driver: 'redis', options })
    const publisher = await startPeer('peer.ts', { driver: 'redis', options })
    const local = createRedisNotifier({ ...options, ...fast })
    const localGot: ChangeBeacon[] = []
    local.subscribe(alice, { type: 'account' }, (b) => localGot.push(b))
    const resyncs = () => subscriber.got.filter((b) => b.types.length === 0).length
    const seen = (modseq: string) => subscriber.got.some((b) => b.modseq === modseq)
    const pub = (modseq: string) =>
      publisher.send({ op: 'pub', beacon: { account: 'alice', mailbox: 'INBOX', modseq, types: ['append'] } })

    subscriber.send({ op: 'sub', account: 'alice' })
    await waitFor(() => resyncs() === 1 && localGot.length === 1, 'subscriptions active')
    pub('1')
    await waitFor(() => seen('1') && localGot.some((b) => b.modseq === 1n), 'beacon 1')

    await v.restart()
    await waitFor(() => resyncs() === 2 && localGot.filter(isResyncBeacon).length === 2, 'resync after the restart')
    pub('2')
    await waitFor(() => seen('2') && localGot.some((b) => b.modseq === 2n), 'beacon 2')

    await local.close()
    for (const p of [subscriber, publisher]) p.send({ op: 'close' })
    await Promise.all([subscriber, publisher].map((p) => new Promise((resolve) => p.child.once('exit', resolve))))
  })
})
