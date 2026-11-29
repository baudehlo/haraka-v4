import { randomBytes } from 'node:crypto'
import net from 'node:net'
import { runDetached } from '../lib/docker.ts'

/** s-auth's port range is 24000–24999; Postgres containers take 24400–24499. */
const PORTS = { from: 24400, to: 24499 }

const free = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })

export async function freePort(from = PORTS.from, to = PORTS.to): Promise<number> {
  const start = from + Math.floor(Math.random() * (to - from + 1))
  for (let i = 0; i <= to - from; i++) {
    const port = from + ((start - from + i) % (to - from + 1))
    if (await free(port)) return port
  }
  throw new Error(`no free port in ${from}-${to}`)
}

export async function waitForTcp(port: number, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect(port, '127.0.0.1')
      s.once('connect', () => {
        s.destroy()
        resolve(true)
      })
      s.once('error', () => resolve(false))
    })
    if (ok) return
    if (Date.now() > deadline) throw new Error(`port ${port} never opened`)
    await new Promise((r) => setTimeout(r, 250))
  }
}

export interface PostgresContainer {
  readonly url: string
  stop(): Promise<void>
}

/**
 * A throwaway `postgres:17` named `haraka-v4-s-auth-pg-<random>` on 127.0.0.1, data on tmpfs. Ready when a query
 * succeeds (`isReady`), since the image's init phase restarts the server once.
 */
export async function startPostgres(
  isReady: (url: string) => Promise<boolean>,
  image = 'postgres:17',
  bin = 'docker',
): Promise<PostgresContainer> {
  const port = await freePort()
  const name = `haraka-v4-s-auth-pg-${randomBytes(4).toString('hex')}`
  const c = await runDetached(
    name,
    ['-e', 'POSTGRES_PASSWORD=haraka', '-p', `127.0.0.1:${port}:5432`, '--tmpfs', '/var/lib/postgresql/data', image],
    bin,
  )
  const url = `postgres://postgres:haraka@127.0.0.1:${port}/postgres`
  try {
    await waitForTcp(port)
    const deadline = Date.now() + 60_000
    while (!(await isReady(url))) {
      if (Date.now() > deadline) throw new Error(`${name} never became ready`)
      await new Promise((r) => setTimeout(r, 250))
    }
    return { url, stop: () => c.stop() }
  } catch (err) {
    await c.stop()
    throw err
  }
}
