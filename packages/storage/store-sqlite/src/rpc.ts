import { createHash } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import type { AccountId, Cancellable, PrincipalId } from '@haraka/core'
import {
  type AccountDriver,
  type AccountOpenOptions,
  type DriverCapabilities,
  type GroupwareAccountDriver,
  type GroupwareDriver,
  groupwareError,
  type MailStoreDriver,
  StoreError,
} from '@haraka/store'
import { decode, encode, fromWire, LineReader, toWire, type WireError } from './codec.ts'

/** AccountDriver methods that return an AsyncIterable of pages; the rest return one value. */
const STREAMS = new Set(['meta', 'changedUids', 'blobs'])
const CALLS = [
  'mailboxes',
  'status',
  'uids',
  'vanished',
  'append',
  'setFlags',
  'copy',
  'expunge',
  'replace',
  'query',
  'sort',
  'createMailbox',
  'renameMailbox',
  'deleteMailbox',
  'updateMailbox',
  'setSubscribed',
  'subscriptions',
  'getAcl',
  'setAcl',
  'getMetadata',
  'setMetadata',
  'quota',
  'changesSince',
  'highestModseq',
  'trimTombstones',
  'claimRecent',
  'verify',
] as const

/** GroupwareAccountDriver methods, sent as `gw.<method>`. */
const GW_STREAMS = new Set(['get', 'query'])
const GW_CALLS = [
  'collections',
  'collection',
  'collectionByName',
  'createCollection',
  'updateCollection',
  'deleteCollection',
  'put',
  'getById',
  'delete',
  'move',
  'changesSince',
  'token',
  'trimTombstones',
  'verify',
  'sharingRows',
  'putSharing',
] as const
const GW = 'gw.'

interface Request {
  readonly id: number
  /** `null` for driver-level methods. */
  readonly a: AccountId | null
  readonly m: string
  readonly p: readonly unknown[]
}

type Reply =
  | { readonly id: number; readonly ok: unknown }
  | { readonly id: number; readonly page: unknown }
  | { readonly id: number; readonly end: true }
  | { readonly id: number; readonly err: WireError }

/**
 * An account opened for a sharee travels as one key, `account NUL principal NUL seen`, so each scope has its own
 * driver in the store process. Account names never hold NUL.
 */
export const scopeKey = (account: AccountId, o: AccountOpenOptions | undefined): AccountId =>
  (o?.perUser ? `${account}\u0000${o.perUser}\u0000${o.seen ?? 'per-user'}` : account) as AccountId

export function scopeOf(key: AccountId): { readonly account: AccountId; readonly opts?: AccountOpenOptions } {
  const [account, perUser, seen] = key.split('\u0000') as [AccountId, PrincipalId | undefined, 'per-user' | 'shared']
  return perUser ? { account, opts: { perUser, seen } } : { account }
}

/** Shard of an account among `count` store processes (08 §6.2: by account hash). */
export function shardOf(account: AccountId, count: number): number {
  return createHash('sha256').update(account).digest().readUInt32BE(0) % count
}

/**
 * Serves a MailStoreDriver on a unix socket: one connection per protocol process, requests multiplexed by id.
 * Paged reads are pulled page by page (`$next`), so a slow reader never makes the store process buffer a mailbox.
 */
export function serveDriver(
  driver: MailStoreDriver & { readonly groupware?: GroupwareDriver },
  socketPath: string,
): Promise<net.Server> {
  const accounts = new Map<AccountId, AccountDriver>()
  const gwAccounts = new Map<AccountId, GroupwareAccountDriver>()
  const groupware = async (id: AccountId, defaults: Parameters<GroupwareDriver['open']>[1] = null) => {
    let d = gwAccounts.get(id)
    if (!d || defaults) {
      d = await (driver.groupware as GroupwareDriver).open(id, defaults)
      gwAccounts.set(id, d)
    }
    return d
  }
  const account = async (key: AccountId) => {
    let d = accounts.get(key)
    if (!d) {
      const { account: id, opts } = scopeOf(key)
      d = await driver.open(id, undefined, opts)
      accounts.set(key, d)
    }
    return d
  }
  const server = net.createServer((socket) => {
    const streams = new Map<number, AsyncIterator<unknown>>()
    const write = lineWriter(socket)
    const send = (r: Reply) => write(`${encode(r)}\n`)
    const pull = async (id: number) => {
      const it = streams.get(id) as AsyncIterator<unknown>
      try {
        const step = await it.next()
        if (step.done) {
          streams.delete(id)
          send({ id, end: true })
        } else send({ id, page: step.value })
      } catch (err) {
        streams.delete(id)
        send({ id, err: toWire(err) })
      }
    }
    const handle = async (req: Request) => {
      if (req.m === '$next') return pull(req.id)
      if (req.m === '$return') {
        await streams.get(req.id)?.return?.()
        streams.delete(req.id)
        return
      }
      try {
        if (req.a === null && req.m.startsWith(GW)) {
          const g = driver.groupware as GroupwareDriver
          if (req.m === 'gw.accounts') {
            streams.set(req.id, g.accounts()[Symbol.asyncIterator]())
            return pull(req.id)
          }
          const account = req.p[0] as AccountId
          if (req.m === 'gw.open') {
            await groupware(account, req.p[1] as Parameters<GroupwareDriver['open']>[1])
            return send({ id: req.id, ok: null })
          }
          gwAccounts.delete(account)
          await g.deleteAccount(account)
          return send({ id: req.id, ok: null })
        }
        if (req.a !== null && req.m.startsWith(GW)) {
          const m = req.m.slice(GW.length)
          const d = (await groupware(req.a)) as unknown as Record<string, (...a: unknown[]) => unknown>
          const fn = d[m] as (...a: unknown[]) => unknown
          if (GW_STREAMS.has(m)) {
            streams.set(req.id, (fn(...req.p) as AsyncIterable<unknown>)[Symbol.asyncIterator]())
            return pull(req.id)
          }
          return send({ id: req.id, ok: await fn(...req.p) })
        }
        if (req.a === null) {
          if (req.m === 'accounts') {
            streams.set(req.id, driver.accounts()[Symbol.asyncIterator]())
            return pull(req.id)
          }
          if (req.m === 'open') {
            await account(req.p[0] as AccountId)
            return send({ id: req.id, ok: null })
          }
          const fn = (driver as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[req.m]
          if (req.m === 'deleteAccount')
            for (const key of accounts.keys()) if (scopeOf(key).account === req.p[0]) accounts.delete(key)
          return send({
            id: req.id,
            ok: await (fn as (...a: unknown[]) => Promise<unknown>).apply(driver, req.p as unknown[]),
          })
        }
        const d = (await account(req.a)) as unknown as Record<string, (...a: unknown[]) => unknown>
        const fn = d[req.m] as (...a: unknown[]) => unknown
        if (STREAMS.has(req.m)) {
          streams.set(req.id, (fn(...req.p) as AsyncIterable<unknown>)[Symbol.asyncIterator]())
          return pull(req.id)
        }
        send({ id: req.id, ok: await fn(...req.p) })
      } catch (err) {
        send({ id: req.id, err: toWire(err) })
      }
    }
    const lines = new LineReader()
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => lines.push(chunk, (line) => void handle(decode(line) as Request)))
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      for (const it of streams.values()) void it.return?.()
      streams.clear()
    })
  })
  fs.rmSync(socketPath, { force: true })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => resolve(server))
  })
}

/**
 * Lines written to `socket` during one loop turn go out as one write, in order: a worker sends many small requests at
 * once, and one write per request was a syscall each (docs/p-perf/DECISIONS.md P25).
 */
export function lineWriter(socket: Pick<net.Socket, 'write'>): (line: string) => void {
  let queued: string[] = []
  return (line) => {
    if (queued.push(line) > 1) return
    setImmediate(() => {
      const out = queued.join('')
      queued = []
      socket.write(out)
    })
  }
}

const unavailable = (why: string) => new StoreError('STORE_UNAVAILABLE', why, { temporary: true })

interface Pending {
  readonly resolve: (r: Reply) => void
  readonly reject: (err: StoreError) => void
}

/** One multiplexed connection to one store process; reconnects on the next call after the process restarted. */
class Connection {
  readonly path: string
  readonly connectTimeoutMs: number
  #socket: net.Socket | null = null
  #write: ((line: string) => void) | null = null
  #connecting: Promise<net.Socket> | null = null
  #next = 0
  readonly #pending = new Map<number, Pending>()

  constructor(path: string, connectTimeoutMs: number) {
    this.path = path
    this.connectTimeoutMs = connectTimeoutMs
  }

  async #connect(): Promise<net.Socket> {
    const deadline = Date.now() + this.connectTimeoutMs
    for (;;) {
      try {
        return await new Promise<net.Socket>((resolve, reject) => {
          const s = net.connect(this.path, () => resolve(s))
          s.once('error', reject)
        })
      } catch (err) {
        if (Date.now() >= deadline) throw unavailable(`store process at ${this.path}: ${(err as Error).message}`)
        await sleep(25)
      }
    }
  }

  async #ready(): Promise<net.Socket> {
    if (this.#socket) return this.#socket
    this.#connecting ??= this.#connect().then((s) => {
      const lines = new LineReader()
      s.setEncoding('utf8')
      s.on('data', (chunk: string) =>
        lines.push(chunk, (line) => {
          const r = decode(line) as Reply
          const p = this.#pending.get(r.id)
          this.#pending.delete(r.id)
          p?.resolve(r)
        }),
      )
      s.on('error', () => s.destroy())
      s.on('close', () => {
        this.#socket = null
        this.#write = null
        for (const p of this.#pending.values()) p.reject(unavailable(`store process at ${this.path} went away`))
        this.#pending.clear()
      })
      this.#socket = s
      this.#write = lineWriter(s)
      return s
    })
    try {
      return await this.#connecting
    } finally {
      this.#connecting = null
    }
  }

  /** Sends a request and waits for its first reply. */
  async request(a: AccountId | null, m: string, p: readonly unknown[], id = ++this.#next): Promise<Reply> {
    await this.#ready()
    const write = this.#write as (line: string) => void
    return new Promise<Reply>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject })
      write(`${encode({ id, a, m, p } satisfies Request)}\n`)
    })
  }

  newId(): number {
    return ++this.#next
  }

  close(): void {
    this.#socket?.destroy()
  }
}

function result(r: Reply): unknown {
  if ('err' in r) throw fromWire(r.err)
  return 'ok' in r ? r.ok : undefined
}

async function* stream(conn: Connection, a: AccountId | null, m: string, p: readonly unknown[], signal?: Cancellable) {
  const id = conn.newId()
  let r = await conn.request(a, m, p, id)
  let done = false
  try {
    for (;;) {
      if ('err' in r) throw fromWire(r.err)
      if ('end' in r) {
        done = true
        return
      }
      yield (r as { page: unknown }).page as never
      signal?.throwIfAborted()
      r = await conn.request(a, '$next', [], id)
    }
  } finally {
    if (!done) void conn.request(a, '$return', [], id).catch(() => undefined)
  }
}

async function* gwStream<T>(pages: AsyncIterable<T>): AsyncGenerator<T> {
  try {
    yield* pages
  } catch (err) {
    throw groupwareError(err)
  }
}

export interface StoreClientOptions {
  /** One socket per store process, index = shard. */
  readonly sockets: readonly string[]
  readonly capabilities: DriverCapabilities
  readonly name?: string
  /** How long a call waits for a restarting store process. */
  readonly connectTimeoutMs?: number
}

export interface StoreClient extends MailStoreDriver {
  /** `SqliteDriver.syncFile` in a store process (chosen by the file's hash): a blob-pack `sync`. */
  syncFile(file: string): Promise<void>
  /** `SqliteDriver.checkpointFile` in a store process (chosen by the file's hash): a blob-pack `checkpoint`. */
  checkpointFile(file: string): Promise<void>
  /** `SqliteDriver.groupware` in the store process owning each account. */
  readonly groupware: GroupwareDriver
}

/**
 * The protocol-process side: a MailStoreDriver whose every call goes to the store process owning the account. A
 * store process crash fails the calls in flight with STORE_UNAVAILABLE (temporary); the next call reconnects.
 */
export function createStoreClient(opts: StoreClientOptions): StoreClient {
  const conns = opts.sockets.map((p) => new Connection(p, opts.connectTimeoutMs ?? 5000))
  const connFor = (account: AccountId) => conns[shardOf(account, conns.length)] as Connection
  const call = async (
    conn: Connection,
    a: AccountId | null,
    m: string,
    p: readonly unknown[],
    signal?: Cancellable,
  ) => {
    signal?.throwIfAborted()
    return result(await conn.request(a, m, p)) as never
  }
  /** Signals stay on this side: an AbortSignal cannot cross the socket. */
  const args = (p: readonly unknown[]) =>
    p.length && (p.at(-1) === undefined || p.at(-1) instanceof AbortSignal) ? p.slice(0, -1) : p
  const signalOf = (p: readonly unknown[]) => (p.at(-1) instanceof AbortSignal ? (p.at(-1) as AbortSignal) : undefined)

  const accountDriver = (account: AccountId, key: AccountId): AccountDriver => {
    const conn = connFor(account)
    const d: Record<string, unknown> = { account, close: async () => {} }
    for (const m of CALLS) d[m] = (...p: unknown[]) => call(conn, key, m, args(p), signalOf(p))
    for (const m of STREAMS) d[m] = (...p: unknown[]) => stream(conn, key, m, args(p), signalOf(p))
    return d as unknown as AccountDriver
  }

  const gwFailure = (err: unknown) => {
    throw groupwareError(err)
  }
  const gwAccountDriver = (account: AccountId): GroupwareAccountDriver => {
    const conn = connFor(account)
    const d: Record<string, unknown> = { account }
    for (const m of GW_CALLS)
      d[m] = (...p: unknown[]) => call(conn, account, `${GW}${m}`, args(p), signalOf(p)).catch(gwFailure)
    for (const m of GW_STREAMS)
      d[m] = (...p: unknown[]) => gwStream(stream(conn, account, `${GW}${m}`, args(p), signalOf(p)))
    return d as unknown as GroupwareAccountDriver
  }
  const groupware: GroupwareDriver = {
    name: opts.name ?? 'sqlite',
    async open(account, defaults, signal) {
      await call(connFor(account), null, 'gw.open', [account, defaults], signal).catch(gwFailure)
      return gwAccountDriver(account)
    },
    deleteAccount: (account, signal) =>
      call(connFor(account), null, 'gw.deleteAccount', [account], signal).catch(gwFailure),
    async *accounts(signal) {
      for (const conn of conns) yield* gwStream(stream(conn, null, 'gw.accounts', [], signal))
    },
  }

  return {
    name: opts.name ?? 'sqlite',
    capabilities: opts.capabilities,
    groupware,
    async open(account, signal, o) {
      const key = scopeKey(account, o)
      await call(connFor(account), null, 'open', [key], signal)
      return accountDriver(account, key)
    },
    createAccount: (account, init, signal) => call(connFor(account), null, 'createAccount', [account, init], signal),
    deleteAccount: (account, signal) => call(connFor(account), null, 'deleteAccount', [account], signal),
    async *accounts(signal) {
      for (const conn of conns) yield* stream(conn, null, 'accounts', [], signal)
    },
    async migrate(signal) {
      let from = Number.POSITIVE_INFINITY
      let to = 0
      for (const conn of conns) {
        const r = (await call(conn, null, 'migrate', [], signal)) as { from: number; to: number }
        from = Math.min(from, r.from)
        to = Math.max(to, r.to)
      }
      return { from, to }
    },
    syncFile: (file) => call(conns[shardOf(file as AccountId, conns.length)] as Connection, null, 'syncFile', [file]),
    checkpointFile: (file) =>
      call(conns[shardOf(file as AccountId, conns.length)] as Connection, null, 'checkpointFile', [file]),
    async close() {
      for (const c of conns) c.close()
    },
  }
}
