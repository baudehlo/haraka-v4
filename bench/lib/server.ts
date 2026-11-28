import { spawn, type ChildProcess } from 'node:child_process'
import net from 'node:net'

export interface ServerCommand {
  command: string
  args: string[]
  env?: Record<string, string>
  cwd?: string
}

export interface RunningServer {
  child: ChildProcess
  output: () => string
  stop: () => Promise<void>
}

/** resolves once a connection gets a 220 greeting */
export async function waitForBanner(port: number, timeoutMs: number, host = '127.0.0.1'): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect({ port, host })
      s.setTimeout(1000)
      s.once('data', (d) => {
        s.destroy()
        resolve(d.toString('latin1').startsWith('220'))
      })
      s.once('error', () => resolve(false))
      s.once('timeout', () => {
        s.destroy()
        resolve(false)
      })
    })
    if (ok) return
    if (Date.now() > deadline) throw new Error(`no SMTP greeting on ${host}:${port} after ${timeoutMs} ms`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** starts the server in its own process group, so stop() also reaches the workers it forks */
export function startServer(cmd: ServerCommand): RunningServer {
  const child = spawn(cmd.command, cmd.args, {
    cwd: cmd.cwd,
    env: { ...process.env, ...cmd.env },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout?.on('data', (d) => (output += d))
  child.stderr?.on('data', (d) => (output += d))
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-(child.pid as number), sig)
    } catch {
      // the group is already gone
    }
  }
  return {
    child,
    output: () => output,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      signal('SIGTERM')
      const timer = setTimeout(() => signal('SIGKILL'), 5000)
      await exited
      clearTimeout(timer)
      signal('SIGKILL')
    },
  }
}
