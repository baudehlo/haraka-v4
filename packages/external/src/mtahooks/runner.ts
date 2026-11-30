import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { ExternalTransport, Logger } from '@haraka/core'

type SpawnSpec = Extract<ExternalTransport, { type: 'spawn' }>

const isNode = (cmd: string) => cmd === 'node' || cmd === process.execPath

/**
 * The argv for a Node scanner under the permission model (00 §4.4): `--permission`, read access to what `allow`
 * lists plus the socket directory, write access to the socket directory and what `allow` lists. Node 24 has no
 * network permission, so `allow.net` is not enforced there. Another program runs as given.
 */
export function permissionArgs(spec: SpawnSpec, socketDir: string): string[] {
  const [cmd = '', ...args] = spec.command
  if (!isNode(cmd)) return [...spec.command]
  const read = [socketDir, ...(spec.allow?.fsRead ?? [])]
  const write = [socketDir, ...(spec.allow?.fsWrite ?? [])]
  return [
    cmd,
    '--permission',
    ...read.map((p) => `--allow-fs-read=${p}`),
    ...write.map((p) => `--allow-fs-write=${p}`),
    ...args,
  ]
}

/** `on-failure` restarts after a non-zero exit or a signal; `always` after any exit. */
export const shouldRestart = (policy: SpawnSpec['restart'], code: number | null): boolean =>
  policy === 'always' || (policy === 'on-failure' && code !== 0)

export interface RunningScanner {
  /** The unix socket the scanner listens on (`HARAKA_MTAHOOKS_SOCKET` in its environment). */
  readonly socket: string
  /** Resolves once the socket accepts a connection. */
  ready(timeoutMs?: number): Promise<void>
  stop(): Promise<void>
}

/**
 * Starts an out-of-process scanner (ExternalTransport `spawn`): a private directory for its socket, the child under
 * the permission flags, restarted by `restart` (`on-failure`: after a non-zero exit; `always`: after any exit), with
 * a backoff that doubles up to 30 s. Its stdout and stderr lines are logged with the plugin's scope.
 */
export function spawnScanner(spec: SpawnSpec, label: string, log: Logger): RunningScanner {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `haraka-mtahooks-${label}-`))
  const socket = path.join(dir, 'scanner.sock')
  const argv = permissionArgs(spec, dir)
  let child: ChildProcess | null = null
  let stopping = false
  let backoff = 500
  let timer: NodeJS.Timeout | undefined

  const relay = (stream: NodeJS.ReadableStream | null, level: 'info' | 'warn') => {
    let buf = ''
    stream?.setEncoding('utf8')
    stream?.on('data', (d: string) => {
      buf += d
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        log[level](`mtahooks ${label}: ${buf.slice(0, nl)}`)
        buf = buf.slice(nl + 1)
      }
    })
  }

  function start(): void {
    fs.rmSync(socket, { force: true })
    const c = spawn(argv[0] as string, argv.slice(1), {
      env: { ...process.env, HARAKA_MTAHOOKS_SOCKET: socket },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child = c
    relay(c.stdout, 'info')
    relay(c.stderr, 'warn')
    c.on('error', (err) => log.error(`mtahooks ${label}: cannot start ${argv[0]}: ${err.message}`))
    c.on('exit', (code, signal) => {
      child = null
      if (stopping) return
      log.warn(`mtahooks ${label}: scanner ${c.pid} exited (${signal ?? code})`)
      if (!shouldRestart(spec.restart, code)) return
      timer = setTimeout(start, backoff)
      backoff = Math.min(backoff * 2, 30_000)
    })
  }
  start()

  return {
    socket,
    async ready(timeoutMs = 10_000) {
      const end = Date.now() + timeoutMs
      for (;;) {
        const up = await new Promise<boolean>((resolve) => {
          const s = net.connect(socket)
          s.once('connect', () => {
            s.destroy()
            resolve(true)
          })
          s.once('error', () => resolve(false))
        })
        if (up) {
          backoff = 500
          return
        }
        if (Date.now() > end) throw new Error(`mtahooks ${label}: scanner socket not ready after ${timeoutMs} ms`)
        await new Promise((r) => setTimeout(r, 50))
      }
    },
    async stop() {
      stopping = true
      clearTimeout(timer)
      const c = child
      if (c !== null) {
        const exited = new Promise((r) => c.once('exit', r))
        c.kill('SIGTERM')
        await exited
      }
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}
