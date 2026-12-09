import net from 'node:net'
import { type RedisEndpointOptions, redisEndpoint } from './endpoint.ts'
import { createRespParser, encodeCommand, RespError, type RespValue } from './resp.ts'

/**
 * Redis (or Valkey) commands with replies, over one connection made on the first command and again on the first one
 * after it drops: a caller that retries anyway (a poll) needs no reconnect loop.
 */
export interface RedisClient {
  /** The reply; rejects with a `RespError` for an error reply, or the connection's error when it fails. */
  command(args: readonly string[]): Promise<RespValue>
  /** Closes the connection, failing the commands in flight; resolves once it is closed. */
  close(): Promise<void>
}

interface Waiter {
  resolve(value: RespValue): void
  reject(err: Error): void
}

interface Connection {
  readonly socket: net.Socket
  send(args: readonly string[]): Promise<RespValue>
}

export function createRedisClient(opts: RedisEndpointOptions = {}): RedisClient {
  const { host, port, username, password, db } = redisEndpoint(opts)
  const handshake: string[][] = []
  if (password !== undefined) handshake.push(username ? ['AUTH', username, password] : ['AUTH', password])
  if (db !== undefined) handshake.push(['SELECT', String(db)])
  let current: Connection | null = null
  let closed = false

  const connect = (): Connection => {
    const socket = net.connect(port, host)
    const waiters: Waiter[] = []
    const parse = createRespParser()
    let failure: Error | undefined
    socket.setNoDelay(true)
    socket.on('data', (chunk) => {
      try {
        for (const value of parse(chunk)) {
          if (socket.destroyed) return
          const w = waiters.shift() as Waiter
          if (value instanceof RespError) w.reject(value)
          else w.resolve(value)
        }
      } catch (err) {
        socket.destroy(err as Error)
      }
    })
    socket.on('error', (err) => {
      failure ??= err
    })
    socket.on('close', () => {
      if (current?.socket === socket) current = null
      const err = failure ?? new Error('redis connection closed')
      for (const w of waiters.splice(0)) w.reject(err)
    })
    const write = (args: readonly string[], w: Waiter) => {
      waiters.push(w)
      socket.write(encodeCommand(args))
    }
    // a refused AUTH or SELECT fails the commands behind it with its own error, clearer than their NOAUTH
    for (const args of handshake) write(args, { resolve: () => undefined, reject: (err) => socket.destroy(err) })
    return { socket, send: (args) => new Promise((resolve, reject) => write(args, { resolve, reject })) }
  }

  return {
    command(args) {
      if (closed) return Promise.reject(new Error('redis client closed'))
      current ??= connect()
      return current.send(args)
    },
    async close() {
      closed = true
      const socket = current?.socket
      if (!socket) return
      const gone = new Promise((resolve) => socket.once('close', resolve))
      socket.destroy()
      await gone
    },
  }
}
