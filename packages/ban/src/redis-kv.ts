import net from 'node:net'
import { HarakaError, type Cancellable, type KeyValueStore, type Logger } from '@haraka/core'
import { createRespParser, encodeCommand, RespError, type RespValue } from './resp.ts'

export interface RedisKvOptions {
  /** `redis://[user[:password]@]host[:port][/db]`; wins over `host`/`port`/`username`/`password`/`db` */
  readonly url?: string
  readonly host?: string
  readonly port?: number
  readonly username?: string
  readonly password?: string
  readonly db?: number
  readonly log: Logger
  /** The first reconnect delay; it doubles per failed attempt up to `maxRetryMs`. */
  readonly retryMs?: number
  readonly maxRetryMs?: number
}

export interface RedisKv extends KeyValueStore {
  /** Sends QUIT after the commands in flight and stops reconnecting. */
  close(): Promise<void>
}

/** INCRBY, and EXPIRE only when the key has no TTL, i.e. this INCRBY created it. One script, so one atomic step. */
const INCR_TTL = `local v = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('TTL', KEYS[1]) == -1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return v`

interface Pending {
  readonly payload: string
  resolve(value: RespValue): void
  reject(err: unknown): void
  settled: boolean
}

const unavailable = (message: string, cause?: unknown) =>
  new HarakaError('KV_UNAVAILABLE', message, { temporary: true, cause })

const seconds = (ttl: number) => String(Math.max(1, Math.ceil(ttl)))

export function redisEndpoint(opts: Omit<RedisKvOptions, 'log'>) {
  const url = opts.url ? new URL(opts.url) : undefined
  const db = url?.pathname.slice(1) || opts.db
  return {
    host: url?.hostname || opts.host || '127.0.0.1',
    port: Number(url?.port || opts.port || 6379),
    username: url?.username ? decodeURIComponent(url.username) : opts.username,
    password: url?.password ? decodeURIComponent(url.password) : opts.password,
    db: db === undefined ? undefined : Number(db),
  }
}

/**
 * A KeyValueStore over one pipelined RESP2 connection to Redis or Valkey. Commands issued while connecting wait for
 * the handshake (AUTH, SELECT); while the connection is down between retries they fail at once with
 * `KV_UNAVAILABLE`, so a caller at connect time never waits on an absent server. A command in flight when the
 * connection drops also fails with `KV_UNAVAILABLE`: whether Redis applied it is unknown.
 */
export function createRedisKv(opts: RedisKvOptions): RedisKv {
  const { host, port, username, password, db } = redisEndpoint(opts)
  const { log } = opts
  const retryMs = opts.retryMs ?? 100
  const maxRetryMs = opts.maxRetryMs ?? 5000
  const where = `${host}:${port}`
  const handshake: string[][] = []
  if (password !== undefined) handshake.push(username ? ['AUTH', username, password] : ['AUTH', password])
  if (db !== undefined) handshake.push(['SELECT', String(db)])

  let socket: net.Socket | undefined
  let ready = false
  let closed = false
  let attempt = 0
  let retry: NodeJS.Timeout | undefined
  let waiting: Pending[] = []
  const inflight: Pending[] = []

  const write = (s: net.Socket, p: Pending) => {
    inflight.push(p)
    s.write(p.payload)
  }

  const raw = (s: net.Socket, args: string[]) =>
    new Promise<RespValue>((resolve, reject) =>
      write(s, { payload: encodeCommand(args), resolve, reject, settled: false }),
    )

  const onReply = (s: net.Socket, value: RespValue) => {
    const p = inflight.shift()
    if (p === undefined) {
      log.error(`redis kv: unexpected reply from ${where}; reconnecting`)
      s.destroy()
      return
    }
    if (p.settled) return
    p.settled = true
    if (value instanceof RespError) p.reject(new HarakaError('KV_COMMAND', `redis kv: ${value.message}`))
    else p.resolve(value)
  }

  const connect = () => {
    const s = net.connect(port, host)
    socket = s
    s.setNoDelay(true)
    const parse = createRespParser()
    let lastError: Error | undefined
    s.on('connect', () => {
      Promise.all(handshake.map((args) => raw(s, args))).then(
        () => {
          ready = true
          attempt = 0
          log.info(`redis kv: connected to ${where}`)
          const queued = waiting
          waiting = []
          for (const p of queued) if (!p.settled) write(s, p)
        },
        (err: Error) => {
          log.error(`redis kv: handshake with ${where} failed: ${err.message}`)
          s.destroy()
        },
      )
    })
    s.on('data', (chunk: Buffer) => {
      try {
        for (const value of parse(chunk)) onReply(s, value)
      } catch (err) {
        log.error(`redis kv: protocol error from ${where}; reconnecting`, err as Error)
        s.destroy()
      }
    })
    s.on('error', (err) => {
      lastError = err
    })
    s.on('close', () => {
      socket = undefined
      ready = false
      const failed = [...inflight.splice(0), ...waiting.splice(0)]
      const err = unavailable(`redis kv: connection to ${where} closed`, lastError)
      for (const p of failed) {
        if (p.settled) continue
        p.settled = true
        p.reject(err)
      }
      if (closed) return
      const delay = Math.min(maxRetryMs, retryMs * 2 ** attempt++)
      const why = lastError === undefined ? '' : ` (${lastError.message})`
      log.warn(`redis kv: connection to ${where} lost${why}; retrying in ${delay}ms`)
      retry = setTimeout(connect, delay)
      retry.unref()
    })
  }

  const command = (args: string[], signal: Cancellable) =>
    new Promise<RespValue>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      if (closed) return reject(unavailable('redis kv: closed'))
      if (socket === undefined) return reject(unavailable(`redis kv: ${where} is unreachable`))
      const onAbort = () => {
        if (p.settled) return
        p.settled = true
        reject(signal?.reason)
      }
      const p: Pending = {
        payload: encodeCommand(args),
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(value)
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort)
          reject(err)
        },
        settled: false,
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      if (ready) write(socket, p)
      else waiting.push(p)
    })

  connect()

  return {
    async get(key, signal) {
      return (await command(['GET', key], signal)) as string | null
    },
    async set(key, value, ttlSeconds, signal) {
      await command(
        ttlSeconds === undefined ? ['SET', key, value] : ['SET', key, value, 'EX', seconds(ttlSeconds)],
        signal,
      )
    },
    async incr(key, by = 1, ttlSeconds, signal) {
      const args =
        ttlSeconds === undefined
          ? ['INCRBY', key, String(by)]
          : ['EVAL', INCR_TTL, '1', key, String(by), seconds(ttlSeconds)]
      return (await command(args, signal)) as number
    },
    async delete(key, signal) {
      return ((await command(['DEL', key], signal)) as number) > 0
    },
    async close() {
      closed = true
      clearTimeout(retry)
      const s = socket
      if (s === undefined) return
      const done = new Promise((resolve) => s.once('close', resolve))
      if (ready) void raw(s, ['QUIT']).catch(() => undefined)
      else s.destroy()
      await done
    },
  }
}
