import { fork } from 'node:child_process'
import { makeMessage } from './message.ts'
import { runSession, type LoadOptions } from './session.ts'
import { mergeStats, newStats, summarise, type LoadSummary, type RawStats } from './stats.ts'

export const defaults: LoadOptions = {
  host: '127.0.0.1',
  port: 2525,
  conns: 50,
  msgs: 10,
  size: 2048,
  pipe: false,
  duration: 10,
  procs: 1,
  starttls: false,
  smtps: false,
  rcpts: 0,
}

/** `key=value` arguments as in the research scripts: `port=2525 conns=50 pipe=1` */
export function parseLoadArgs(argv: string[]): LoadOptions & { out?: string } {
  const raw = Object.fromEntries(argv.map((a) => a.split('=') as [string, string]))
  const opt: LoadOptions & { out?: string } = { ...defaults }
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'out') opt.out = v
    else if (k === 'host') opt.host = v
    else if (k === 'pipe' || k === 'starttls' || k === 'smtps') opt[k] = v === '1' || v === 'true'
    else if (k in defaults) (opt as unknown as Record<string, number>)[k] = Number(v)
    else throw new Error(`smtpgen: unknown option ${k}`)
  }
  return opt
}

/** this process's share of the sessions, relaunched until the duration ends */
export async function runShare(opt: LoadOptions, conns: number): Promise<RawStats> {
  const msg = makeMessage(opt.size)
  const stats = newStats()
  const start = performance.now()
  const deadline = start + opt.duration * 1000
  const loop = async () => {
    while (performance.now() <= deadline) await runSession(opt, msg, stats, deadline)
  }
  await Promise.all(Array.from({ length: conns }, loop))
  stats.elapsed = (performance.now() - start) / 1000
  return stats
}

const workerFile = new URL('./worker.ts', import.meta.url)

/** spreads the sessions over `procs` processes so the generator is not the bottleneck */
export async function runLoad(opt: LoadOptions): Promise<{ opt: LoadOptions } & LoadSummary> {
  const share = Math.ceil(opt.conns / opt.procs)
  const parts =
    opt.procs === 1
      ? [await runShare(opt, share)]
      : await Promise.all(
          Array.from(
            { length: opt.procs },
            () =>
              new Promise<RawStats>((resolve, reject) => {
                const child = fork(workerFile, [JSON.stringify({ opt, share })])
                child.once('message', (m) => resolve(m as RawStats))
                child.once('error', reject)
              }),
          ),
        )
  return { opt, ...summarise(mergeStats(parts)) }
}
