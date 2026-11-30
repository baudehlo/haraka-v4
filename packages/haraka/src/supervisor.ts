import { type ChildProcess, fork } from 'node:child_process'
import cluster from 'node:cluster'
import type { Logger } from '@haraka/core'

export interface SupervisorOptions {
  readonly workers: number
  /** The worker entry (the CLI) and its arguments. */
  readonly exec: string
  readonly args: readonly string[]
  readonly drainMs: number
  readonly log: Logger
  /** `reuseport`: independent processes, the kernel balances accepts (Linux); `cluster`: round-robin via the primary. */
  readonly mode?: 'reuseport' | 'cluster'
  /** Restart a worker that exits on its own after this delay, doubling with each crash of that worker (max 30 s). */
  readonly restartDelayMs?: number
  readonly platform?: NodeJS.Platform
}

export interface Supervisor {
  readonly pids: () => readonly number[]
  /** SIGTERM to every worker, then SIGKILL after the drain deadline (+5 s); resolves when all have exited. */
  stop(): Promise<void>
  /** SIGHUP to every worker: config reload. */
  reload(): void
  /** v3 SIGUSR2: one worker at a time drains (SIGTERM) and a fresh one replaces it as soon as it exits. */
  restart(): Promise<void>
}

interface Child {
  readonly kill: (signal: NodeJS.Signals) => void
  readonly pid: number | undefined
  readonly onExit: (fn: (code: number | null, signal: NodeJS.Signals | null) => void) => void
}

const wrap = (c: ChildProcess | { process: ChildProcess; kill(sig?: string): void }): Child => {
  const proc = 'process' in c ? c.process : c
  return {
    kill: (sig) => proc.kill(sig),
    get pid() {
      return proc.pid
    },
    onExit: (fn) => proc.once('exit', fn),
  }
}

/**
 * The primary process of 00 §3.2.6: it only supervises. It never loads plugins and never sits in the accept path:
 * on Linux each worker binds with SO_REUSEPORT; elsewhere (macOS dev) node:cluster shares the listen handle round
 * robin. Lines it logs carry the `[supervisor]` scope.
 */
export function supervise(opts: SupervisorOptions): Supervisor {
  const mode = opts.mode ?? ((opts.platform ?? process.platform) === 'linux' ? 'reuseport' : 'cluster')
  const baseDelay = opts.restartDelayMs ?? 1000
  const log = opts.log.child({ scope: 'supervisor', origin: 'supervisor' })
  const children = new Map<number, Child>()
  const crashes = new Map<number, number>()
  const restarting = new Set<number>()
  let stopping = false
  if (mode === 'cluster') {
    cluster.schedulingPolicy = cluster.SCHED_RR
    cluster.setupPrimary({ exec: opts.exec, args: [...opts.args] })
  }
  const start = (n: number) => {
    const env = { ...process.env, HARAKA_WORKER: String(n), ...(mode === 'reuseport' ? { HARAKA_REUSEPORT: '1' } : {}) }
    const child =
      mode === 'cluster'
        ? wrap(cluster.fork(env) as unknown as { process: ChildProcess; kill(sig?: string): void })
        : wrap(fork(opts.exec, [...opts.args], { env, stdio: 'inherit' }))
    children.set(n, child)
    log.info(`worker ${n} started pid=${child.pid}`)
    child.onExit((code, signal) => {
      children.delete(n)
      if (stopping) return
      if (restarting.delete(n)) return start(n)
      const crashed = (crashes.get(n) ?? 0) + 1
      crashes.set(n, crashed)
      const delay = Math.min(30_000, baseDelay * 2 ** (crashed - 1))
      log.error(`worker ${n} exited code=${code} signal=${signal}; restarting in ${delay} ms`)
      setTimeout(() => {
        if (!stopping) start(n)
      }, delay).unref()
    })
  }
  for (let n = 1; n <= opts.workers; n++) start(n)
  return {
    pids: () => [...children.values()].map((c) => c.pid as number),
    reload() {
      for (const c of children.values()) c.kill('SIGHUP')
    },
    async restart() {
      for (const [n, c] of [...children]) {
        const exited = new Promise<void>((resolve) => c.onExit(() => resolve()))
        restarting.add(n)
        log.info(`worker ${n} restarting`)
        c.kill('SIGTERM')
        await exited
      }
    },
    async stop() {
      stopping = true
      const exits = [...children.values()].map((c) => new Promise<void>((resolve) => c.onExit(() => resolve())))
      for (const c of children.values()) c.kill('SIGTERM')
      const timer = setTimeout(() => {
        for (const c of children.values()) c.kill('SIGKILL')
      }, opts.drainMs + 5000)
      await Promise.all(exits)
      clearTimeout(timer)
      log.info('all workers stopped')
    },
  }
}
