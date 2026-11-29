import { createConfigLoader } from '@haraka/config'
import { createLogger, type LogRecord } from '@haraka/core'
import type { ServiceContext } from 'haraka'
import { webmailService } from '../../src/service.ts'
import { serve } from './http.ts'
import { JmapFake, seed } from './jmap-fake.ts'

export interface DevServer {
  readonly url: string
  readonly fake: JmapFake
  readonly logs: LogRecord[]
  close(): Promise<void>
}

export interface DevServerOptions {
  readonly port?: number
  readonly count?: number
  readonly webmail?: Record<string, unknown>
  readonly assets?: string
}

/**
 * The webmail service and the fake JMAP + auth server behind one listener, as the suite's shared HTTP listener
 * will mount them. Playwright runs against this until `npm run dev:suite` serves the real JMAP.
 */
export async function devServer(opts: DevServerOptions = {}): Promise<DevServer> {
  const logs: LogRecord[] = []
  const log = createLogger({ sinks: [{ format: 'json', write: (r) => void logs.push(r) }] }, { scope: 'boot' })
  const config = createConfigLoader(
    {
      kind: 'objects',
      objects: { webmail: { main: { ...(opts.assets ? { assets: opts.assets } : {}), ...opts.webmail } } },
      env: false,
    },
    log,
  )
  const fake = new JmapFake({
    users: [
      { username: 'alice@example.com', password: 'alice-password', name: 'Alice Example' },
      { username: 'bob@example.net', password: 'bob-password', name: 'Bob Builder' },
    ],
  })
  seed(fake, 'alice@example.com', opts.count ?? 60)
  const ctx = { config, log, services: undefined, kernel: undefined, signal: undefined } as unknown as ServiceContext
  const service = await webmailService()(ctx)
  await service.start?.()
  const mount = service.http?.[0]
  if (mount === undefined) throw new Error('no mount')
  const server = await serve(async (req, signal) => {
    const path = new URL(req.url).pathname
    if (path === mount.prefix || path.startsWith(`${mount.prefix}/`)) return mount.handle(req, signal)
    if (path === '/') return new Response(null, { status: 302, headers: { location: `${mount.prefix}/` } })
    return fake.handle(req)
  }, opts.port ?? 0)
  return {
    url: server.url,
    fake,
    logs,
    close: async () => {
      fake.close()
      await server.close()
      await config.close()
    },
  }
}

if (import.meta.main) {
  const arg = (name: string, fallback: number): number => {
    const i = process.argv.indexOf(`--${name}`)
    return i === -1 ? fallback : Number(process.argv[i + 1])
  }
  const s = await devServer({ port: arg('port', 26080), count: arg('count', 200) })
  process.stdout.write(`webmail dev server on ${s.url}/webmail/ (alice@example.com / alice-password)\n`)
}
