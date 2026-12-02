import fs from 'node:fs'
import net from 'node:net'
import tls from 'node:tls'

/**
 * Runs inside the Linux container of workers-linux.test.ts: real protocol traffic on every listener of a `nodes=2`
 * suite, and which processes hold a listening socket on each port (/proc). Prints one JSON report on stdout.
 *   node workers-probe.ts '<json Spec>'
 */
export interface Probe {
  readonly name: string
  readonly port: number
  readonly tls?: boolean
  /** `[line to send or null for the greeting, reply that must arrive]` */
  readonly steps: readonly (readonly [string | null, string])[]
}

export interface Spec {
  readonly probes: readonly Probe[]
  readonly rounds: number
  readonly http: { readonly port: number; readonly paths: readonly (readonly [string, number, string?])[] }
}

export interface Report {
  readonly failures: readonly string[]
  readonly ok: number
  /** worker number → pid, from HARAKA_WORKER in each process's environment */
  readonly workers: Record<string, number>
  /** port → pids holding a listening socket on it */
  readonly listening: Record<string, number[]>
  readonly storeProcesses: number[]
}

async function dialog(p: Probe): Promise<void> {
  const socket: net.Socket = p.tls
    ? tls.connect({ host: '127.0.0.1', port: p.port, rejectUnauthorized: false })
    : net.connect(p.port, '127.0.0.1')
  let text = ''
  socket.setEncoding('latin1')
  socket.on('data', (d: string) => {
    text += d
  })
  const closed = new Promise<Error>((resolve) =>
    socket.once('error', resolve).once('close', () => resolve(new Error('closed'))),
  )
  try {
    for (const [send, expect] of p.steps) {
      if (send !== null) socket.write(`${send}\r\n`)
      const re = new RegExp(expect, 'm')
      const end = Date.now() + 10_000
      while (!re.test(text)) {
        const why = await Promise.race([closed, new Promise<null>((r) => setTimeout(() => r(null), 10))])
        if ((why !== null && !re.test(text)) || Date.now() > end)
          throw new Error(
            `${p.name}: no /${expect}/ after ${send ?? 'connect'} (${why?.message ?? 'timeout'}): ${text.slice(-200)}`,
          )
      }
      text = ''
    }
  } finally {
    socket.destroy()
  }
}

async function get(port: number, [path, status, body]: readonly [string, number, string?]): Promise<void> {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: { authorization: `Basic ${Buffer.from('alice@suite.test:alice-dev-password').toString('base64')}` },
  })
  const text = await res.text()
  if (res.status !== status || (body !== undefined && !text.includes(body)))
    throw new Error(`http ${path}: ${res.status} ${text.slice(0, 200)}`)
}

const read = (f: string) => {
  try {
    return fs.readFileSync(f, 'latin1')
  } catch {
    return ''
  }
}

function processes(): { workers: Record<string, number>; store: number[]; fds: Map<number, Set<string>> } {
  const workers: Record<string, number> = {}
  const store: number[] = []
  const fds = new Map<number, Set<string>>()
  for (const entry of fs.readdirSync('/proc')) {
    const pid = Number(entry)
    if (!Number.isInteger(pid)) continue
    const env = read(`/proc/${pid}/environ`).split('\0')
    const worker = env.find((e) => e.startsWith('HARAKA_WORKER='))
    if (worker && read(`/proc/${pid}/cmdline`).includes('cli.ts')) workers[worker.slice('HARAKA_WORKER='.length)] = pid
    if (read(`/proc/${pid}/cmdline`).includes('store-sqlite')) store.push(pid)
    const inodes = new Set<string>()
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        const m = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))
        if (m) inodes.add(m[1] as string)
      }
    } catch {}
    fds.set(pid, inodes)
  }
  return { workers, store, fds }
}

function listening(fds: Map<number, Set<string>>): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    for (const line of read(table).split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/)
      if (cols[3] !== '0A') continue
      const port = String(Number.parseInt((cols[1] as string).split(':')[1] as string, 16))
      for (const [pid, inodes] of fds) if (inodes.has(cols[9] as string)) out[port] = [...(out[port] ?? []), pid]
    }
  }
  return out
}

if (import.meta.main) {
  const spec = JSON.parse(process.argv[2] as string) as Spec
  const failures: string[] = []
  let ok = 0
  for (let round = 0; round < spec.rounds; round++) {
    const runs = [...spec.probes.map((p) => dialog(p)), ...spec.http.paths.map((p) => get(spec.http.port, p))]
    for (const r of await Promise.allSettled(runs)) {
      if (r.status === 'fulfilled') ok++
      else failures.push((r.reason as Error).message)
    }
  }
  const { workers, store, fds } = processes()
  const report: Report = { failures, ok, workers, listening: listening(fds), storeProcesses: store }
  process.stdout.write(`${JSON.stringify(report)}\n`)
}
