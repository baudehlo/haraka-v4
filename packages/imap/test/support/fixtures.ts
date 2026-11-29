import type { AccountId, AuthIdentity, ListenerName, Logger, PrincipalId } from '@haraka/core'
import type { SaslExchange, SaslMechanism, SaslService } from '@haraka/auth'
import { messageIndexer } from '@haraka/message-index'
import {
  createInProcessNotifier,
  createMemoryBlobStore,
  createMemoryDriver,
  createStoreService,
  type StoreService,
} from '@haraka/store'
import { createWireDriver, type DriverOptions, type RunningListener } from '@haraka/wire'
import { createImapHandler, type ImapHandler, type ImapHandlerOptions } from '../../src/index.ts'

/** An in-memory SASL service (PLAIN, LOGIN, password check) until the auth package's merges. */
export function fixtureSasl(users: Readonly<Record<string, string>>, opts: { plaintext?: boolean } = {}): SaslService {
  const identity = (username: string, mechanism: string): AuthIdentity => ({
    principal: username as PrincipalId,
    account: username as AccountId,
    username,
    authzid: null,
    mechanism,
    credential: 'password',
    tenant: null,
    domain: null,
  })
  const check = (u: string, p: string) => Object.hasOwn(users, u) && users[u] === p
  const plain: SaslMechanism = {
    name: 'PLAIN',
    requiresTls: true,
    channelBinding: false,
    verifies: ['password'],
    start(): SaslExchange {
      let asked = false
      return {
        async step(response) {
          if (response === null && !asked) {
            asked = true
            return { type: 'challenge', data: new Uint8Array(0) }
          }
          const [authz = '', user = '', pass = ''] = Buffer.from(response ?? [])
            .toString('utf8')
            .split('\0')
          if (authz && authz !== user) return { type: 'failure', reason: 'bad-credentials' }
          return check(user, pass)
            ? { type: 'success', identity: identity(user, 'PLAIN') }
            : { type: 'failure', reason: 'bad-credentials' }
        },
        abort() {},
      }
    },
  }
  const login: SaslMechanism = {
    name: 'LOGIN',
    requiresTls: true,
    channelBinding: false,
    verifies: ['password'],
    start(): SaslExchange {
      let user: string | null = null
      let started = false
      return {
        async step(response) {
          if (!started) {
            started = true
            if (response === null) return { type: 'challenge', data: Buffer.from('Username:') }
          }
          if (user === null) {
            user = Buffer.from(response ?? []).toString('utf8')
            return { type: 'challenge', data: Buffer.from('Password:') }
          }
          const pass = Buffer.from(response ?? []).toString('utf8')
          return check(user, pass)
            ? { type: 'success', identity: identity(user, 'LOGIN') }
            : { type: 'failure', reason: 'bad-credentials' }
        },
        abort() {},
      }
    },
  }
  const mechanisms = [plain, login]
  return {
    mechanisms: (ctx) => mechanisms.filter((m) => !m.requiresTls || ctx.tls || opts.plaintext).map((m) => m.name),
    start: (name, ctx) => {
      const m = mechanisms.find((x) => x.name === name)
      return m && (!m.requiresTls || ctx.tls || opts.plaintext) ? m.start(ctx) : null
    },
    async verifyPassword(username, password) {
      if (username === 'tempfail') return { ok: false, reason: 'temporary' }
      return check(username, password)
        ? { ok: true, identity: identity(username, 'LOGIN') }
        : { ok: false, reason: 'bad-credentials' }
    },
  }
}

export function memoryStore(): StoreService {
  return createStoreService({
    driver: createMemoryDriver(),
    blobs: createMemoryBlobStore(),
    notifier: createInProcessNotifier(),
    indexer: messageIndexer,
  })
}

export function driverOptions(port: number, overrides: Partial<DriverOptions> = {}): DriverOptions {
  return {
    listener: { name: 'imap' as ListenerName, protocol: 'imap', host: '127.0.0.1', port, implicitTls: false },
    tls: { mode: 'none', certStore: { name: 'none', lookup: async () => null } },
    proxy: { enabled: false, versions: [], trusted: [], headerTimeoutMs: 1000 },
    timeouts: { idleMs: 1_800_000, writeStallMs: 60_000 },
    backpressure: { readHighWaterMark: 1 << 20, writeHighWaterMark: 1 << 20, corkPerTurn: true },
    logProtocol: false,
    ...overrides,
  }
}

export interface TestServer {
  readonly port: number
  readonly store: StoreService
  readonly handler: ImapHandler
  readonly lines: string[]
  close(): Promise<void>
}

let nextPort = 23000 + (process.pid % 40) * 20

/** A port of this agent's range (23000–23899), different per test process. */
export function freePort(): number {
  nextPort++
  if (nextPort >= 23900) nextPort = 23000
  return nextPort
}

export async function startImap(
  opts: Partial<ImapHandlerOptions> & { users?: Record<string, string>; driver?: Partial<DriverOptions> } = {},
  log?: Logger,
): Promise<TestServer> {
  const store = opts.store ?? memoryStore()
  const handler = createImapHandler({
    store,
    sasl: opts.sasl ?? fixtureSasl(opts.users ?? { alice: 'pw', bob: 'pw' }, { plaintext: true }),
    ...opts,
    settings: typeof opts.settings === 'function' ? opts.settings : { loginRequiresTls: false, ...opts.settings },
  })
  const lines: string[] = []
  const logger =
    log ??
    (await import('../../../../conformance/smtp/log.ts')).textLogger((l) => lines.push(l), { scope: 'boot' }, 'debug')
  let listener: RunningListener | null = null
  for (let attempt = 0; !listener; attempt++) {
    try {
      listener = await createWireDriver().listen(
        { options: driverOptions(freePort(), opts.driver), handler, reusePort: false, backlog: 128 },
        logger,
      )
    } catch (err) {
      if (attempt > 20 || (err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err
    }
  }
  const running = listener
  return {
    port: running.info.port,
    store,
    handler,
    lines,
    async close() {
      await running.drain(100)
    },
  }
}
