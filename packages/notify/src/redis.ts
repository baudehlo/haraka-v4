import net from 'node:net'
import type { AccountId, Cancellable } from '@haraka/core'
import type { ChangeBeacon, MailboxSet, Notifier } from '@haraka/store'
import { createOutbox, ignore, keepConnected, type RetryOptions } from './link.ts'
import { createRespParser, encodeCommand, RespError, type RespValue } from './resp.ts'
import { createSubscriptions, fromWire, toWire, type WireBeacon } from './subscriptions.ts'

export interface RedisNotifierOptions extends RetryOptions {
  /** `redis://[user[:password]@]host[:port]`; or give `host`/`port`/`password` */
  readonly url?: string
  readonly host?: string
  readonly port?: number
  readonly username?: string
  readonly password?: string
  /** channel = prefix + account id (default `haraka:beacon:`) */
  readonly channelPrefix?: string
  /** PUBLISH commands kept while Redis is unreachable (default 10 000) */
  readonly queueLimit?: number
  /** error replies (a failed AUTH) and protocol violations, after which the connection is dropped and retried */
  readonly onError?: (err: Error) => void
}

/** where and as whom to connect: `url` wins over `host`/`port`/`username`/`password` */
export function redisEndpoint(opts: RedisNotifierOptions) {
  const url = opts.url ? new URL(opts.url) : undefined
  return {
    host: url?.hostname || opts.host || '127.0.0.1',
    port: Number(url?.port || opts.port || 6379),
    username: url?.username ? decodeURIComponent(url.username) : opts.username,
    password: url?.password ? decodeURIComponent(url.password) : opts.password,
  }
}

/**
 * Redis (or Valkey) pub/sub, one channel per account, over two connections: one PUBLISHes, one SUBSCRIBEs. Listeners
 * get a resync beacon (`isResyncBeacon`) when Redis confirms an account's SUBSCRIBE, which happens again after every
 * reconnect. `publish` never throws: while Redis is down, PUBLISH commands wait in a bounded queue.
 */
export function createRedisNotifier(opts: RedisNotifierOptions = {}): Notifier {
  const { host, port, username, password } = redisEndpoint(opts)
  const prefix = opts.channelPrefix ?? 'haraka:beacon:'
  const onError = opts.onError ?? ignore
  const auth = password === undefined ? '' : encodeCommand(username ? ['AUTH', username, password] : ['AUTH', password])
  const connect = () => net.connect(port, host)

  /** RESP replies of one connection; a protocol violation drops the connection */
  const replies = (socket: net.Socket, onReply: (value: RespValue) => void) => {
    const parse = createRespParser()
    return (chunk: Buffer) => {
      try {
        for (const value of parse(chunk)) {
          if (value instanceof RespError) onError(value)
          else onReply(value)
        }
      } catch (err) {
        onError(err as Error)
        socket.destroy()
      }
    }
  }

  const publisher = keepConnected(
    connect,
    (socket) => {
      socket.write(auth)
      outbox.flush(socket)
      return replies(socket, () => undefined)
    },
    opts,
  )
  const outbox = createOutbox(() => publisher, opts.queueLimit ?? 10_000)

  const channel = (account: string) => prefix + account
  let subscriber: ReturnType<typeof keepConnected> | undefined
  const subs = createSubscriptions({
    first: (account) => subscriber?.socket()?.write(encodeCommand(['SUBSCRIBE', channel(account)])),
    last: (account) => subscriber?.socket()?.write(encodeCommand(['UNSUBSCRIBE', channel(account)])),
  })
  const onPush = (value: RespValue) => {
    if (!Array.isArray(value)) return
    const [kind, ch, payload] = value as string[]
    const account = (ch as string).slice(prefix.length) as AccountId
    if (kind === 'subscribe') subs.resync(account)
    else if (kind === 'message') subs.deliver(fromWire(JSON.parse(payload as string) as WireBeacon))
  }
  subscriber = keepConnected(
    connect,
    (socket) => {
      const channels = [...subs.accounts()].map(channel)
      socket.write(auth + (channels.length ? encodeCommand(['SUBSCRIBE', ...channels]) : ''))
      return replies(socket, onPush)
    },
    opts,
  )

  return {
    name: 'redis',
    async publish(beacon: ChangeBeacon) {
      outbox.send(encodeCommand(['PUBLISH', channel(beacon.account), JSON.stringify(toWire(beacon))]))
    },
    subscribe(account: AccountId, set: MailboxSet, listener: (b: ChangeBeacon) => void, signal?: Cancellable) {
      return subs.add(account, set, listener, signal)
    },
    async close() {
      publisher.close()
      subscriber?.close()
      subs.clear()
    },
  }
}
