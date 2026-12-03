import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clockServiceRef, createServer, dnsServiceRef, type LogRecord, type Server } from 'haraka'
import { Zone } from './zone.ts'

const here = (f: string) => fileURLToPath(new URL(f, import.meta.url))

export const OPERATOR = { username: 'root@admin.test', password: 'root-password' }
export const ME = 'mail.admin.test'
/** The public address onboard.ini declares: SPF `ip4:`, the A record and the PTR check. */
export const SERVER_IP = '192.0.2.10'

export interface Suite {
  readonly server: Server
  readonly url: string
  readonly smtp: { readonly mx: number; readonly submission: number }
  readonly zone: Zone
  readonly logs: LogRecord[]
  /** The server's clock: `freeze` stops it at `at`, `run` restarts it at the real time. */
  readonly clock: { freeze(at: number): void; run(): void }
  close(): Promise<void>
}

export interface SuiteOptions {
  readonly port?: number
  /** Mount `/__test` (zone controls). */
  readonly testHooks?: boolean
  /** The admin UI's `assets` dir; default: the package's ui-dist, built at start when missing. */
  readonly assets?: string
  /** Keep the data here instead of a temp dir removed on close. */
  readonly dataDir?: string
  /** http.ini `[admin] token`: the core's operator routes then refuse loopback clients without it. */
  readonly adminToken?: string
}

/**
 * The real server composed as an install would be: store, s-auth (SQLite directory, bootstrap operator), SMTP,
 * local delivery, outbound, autoconfig, the onboard API and the admin UI, on one HTTP
 * listener. DNS is the test zone; no http.ini admin token, so the core's operator routes answer loopback clients.
 */
export async function startSuite(opts: SuiteOptions = {}): Promise<Suite> {
  const tmp = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-admin-ui-'))
  const logs: LogRecord[] = []
  const zone = new Zone()
  let frozen: number | null = null
  const clock = {
    now: () => frozen ?? Date.now(),
    monotonic: () => performance.now(),
    freeze: (at: number) => {
      frozen = at
    },
    run: () => {
      frozen = null
    },
  }
  let server: Server | undefined
  try {
    server = await createServer({
      config: {
        services: [
          'store',
          '@haraka/auth',
          '@haraka/autoconfig',
          '@haraka/onboard',
          'smtp',
          'deliver',
          'outbound',
          ...(opts.testHooks ? [here('./test-hooks.ts')] : []),
          '@haraka/admin-ui',
        ],
        me: ME,
        smtp: {
          main: { early_talker_delay: '0ms' },
          'listener:mx': { host: '127.0.0.1', port: 0, tls: 'none', auth: 'none' },
          'listener:submission': { host: '127.0.0.1', port: 0, tls: 'none', auth: 'required' },
        },
        http: {
          main: { host: '127.0.0.1', port: opts.port ?? 0 },
          ...(opts.adminToken ? { admin: { token: opts.adminToken } } : {}),
        },
        store: { main: { driver: 'memory', blob: 'memory' }, search: { dir: path.join(tmp, 'search') } },
        queue: { main: { dir: path.join(tmp, 'queue'), fsync: false } },
        outbound: { main: { me: ME } },
        auth: {
          // PLAIN without TLS lets tests submit over a plain loopback socket.
          main: { scrypt_cost: 10, scram_iterations: 4096, plaintext_without_tls: true },
          directory: { path: path.join(tmp, 'directory.sqlite') },
          bootstrap: { operator: OPERATOR.username, password: OPERATOR.password },
        },
        onboard: { main: { ipv4: [SERVER_IP] }, dkim: { dir: path.join(tmp, 'dkim') } },
        admin: { main: { title: 'Haraka Admin', ...(opts.assets ? { assets: opts.assets } : {}) } },
      },
      services: [
        { ref: dnsServiceRef, impl: zone },
        { ref: clockServiceRef, impl: clock },
      ],
      log: { sinks: [{ format: 'json', write: (r) => void logs.push(r) }] },
    })
    await server.listen()
  } catch (err) {
    await server?.close()
    if (opts.dataDir === undefined) fs.rmSync(tmp, { recursive: true, force: true })
    throw err
  }
  const port = (name: string) => server?.listeners.find((l) => l.name === name)?.port as number
  const s = server
  return {
    server: s,
    url: `http://127.0.0.1:${s.http?.port}`,
    smtp: { mx: port('mx'), submission: port('submission') },
    zone,
    logs,
    clock,
    close: async () => {
      await s.close()
      if (opts.dataDir === undefined) fs.rmSync(tmp, { recursive: true, force: true })
    },
  }
}
