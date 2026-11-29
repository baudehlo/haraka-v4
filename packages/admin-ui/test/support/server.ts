import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, dnsServiceRef, type LogRecord, type Server } from 'haraka'
import { Zone } from './zone.ts'

const here = (f: string) => fileURLToPath(new URL(f, import.meta.url))

export const OPERATOR = { username: 'root@admin.test', password: 'root-password' }
export const ME = 'mail.admin.test'

export interface Suite {
  readonly server: Server
  readonly url: string
  readonly smtp: { readonly mx: number; readonly submission: number }
  readonly zone: Zone
  readonly logs: LogRecord[]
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
 * local delivery, outbound, the onboard API (the fixture until @haraka/onboard lands) and the admin UI, on one HTTP
 * listener. DNS is the test zone; no http.ini admin token, so the core's operator routes answer loopback clients.
 */
export async function startSuite(opts: SuiteOptions = {}): Promise<Suite> {
  const tmp = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-admin-ui-'))
  const logs: LogRecord[] = []
  const zone = new Zone()
  let server: Server | undefined
  try {
    server = await createServer({
      config: {
        services: [
          'store',
          '@haraka/auth',
          'smtp',
          'deliver',
          'outbound',
          here('./onboard-fixture.ts'),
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
        store: { main: { driver: 'memory', blob: 'memory' } },
        queue: { main: { dir: path.join(tmp, 'queue'), fsync: false } },
        outbound: { main: { me: ME } },
        auth: {
          // PLAIN without TLS lets tests submit over a plain loopback socket.
          main: { scrypt_cost: 10, scram_iterations: 4096, plaintext_without_tls: true },
          directory: { path: path.join(tmp, 'directory.sqlite') },
          bootstrap: { operator: OPERATOR.username, password: OPERATOR.password },
        },
        admin: { main: { title: 'Haraka Admin', ...(opts.assets ? { assets: opts.assets } : {}) } },
      },
      services: [{ ref: dnsServiceRef, impl: zone }],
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
    close: async () => {
      await s.close()
      if (opts.dataDir === undefined) fs.rmSync(tmp, { recursive: true, force: true })
    },
  }
}
