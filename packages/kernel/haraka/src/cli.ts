#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { runAuthCli } from '@haraka/auth'
import { packCli } from '@haraka/blob-pack'
import { bundledPluginsDir, renameV3Plugins } from '@haraka/legacy'
import { createConfigLoader, type ConfigLoader } from '@haraka/config/schema'
import {
  createLogger,
  type Logger,
  type Metrics,
  metricsServiceRef,
  parsePluginsFile,
  resolvePlugin,
  textSink,
} from '@haraka/core'
import { readAdminToken } from './admin-token.ts'
import { httpSchema, readListeners, readServices, readSmtpConfig, workerCount } from './config.ts'
import { builtinPlugins, createServer } from './create-server.ts'
import type { Server } from './server.ts'
import { startSharedStore } from './store-service.ts'
import { supervise, supervisedWorker, WORKER_READY } from './supervisor.ts'
import * as v3 from './v3-cli.ts'

const USAGE = `usage:
  haraka -c <dir>                 run the server (config in <dir>/config)
  haraka config check [-c <dir>]  validate the configuration
  haraka explain <id> [-c <dir>]  every decision and change for a transaction or queue id
  haraka mcp [-c <dir>]           MCP operator tools over stdio for the running server (HARAKA_TOKEN, or
                                  HARAKA_USER and HARAKA_PASSWORD of an operator)
  haraka auth -c <dir> <command>  users, domains, aliases, passwords (haraka auth help)
  haraka blob verify|repair|rebuild <dir>   the blob pack store
  haraka store verify [--repair] [account...] [-c <dir>]   accounts and the share index of the running server
  haraka quickstart <domain>      write a working suite install (haraka quickstart --help)
  haraka --version
v3 compatibility:
  haraka -l [-c <dir>]            list the plugins available
  haraka -o [-c <dir>]            config/plugins in order, with the hooks each registers
  haraka -p <name> [-c <dir>] [--legacy] [--check] [--force]   scaffold a new plugin
  haraka -t <plugin|all> [-c <dir>] [options]                  test plugin(s) in-process (haraka -t --help)
  haraka --qlist | --qstat [-c <dir>]       the queue (admin API)
  haraka --qunstick [domain] [-c <dir>]     retry deferred mail now`

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '')
}

export interface CliIo {
  readonly out: (text: string) => void
  readonly err: (text: string) => void
  readonly fetch: typeof fetch
  readonly stdin?: () => Promise<Buffer>
}

const defaultIo: CliIo = {
  out: (t) => void process.stdout.write(t),
  err: (t) => void process.stderr.write(t),
  fetch: (...a) => fetch(...a),
}

/** `haraka -c <dir>`: `<dir>/config` when it exists (v3 layout), else `<dir>` itself. */
export function configDir(dir: string): string {
  const nested = path.join(dir, 'config')
  return fs.existsSync(nested) ? nested : dir
}

const quietLog = (): Logger => createLogger({ sinks: [], level: 'emerg' }, { scope: 'config' })

const noConfig = (dir: string) => `config directory ${dir} does not exist (haraka quickstart <domain> writes one)`

/** Loads everything boot validates, without listening or loading plugins' code; returns the problems found. */
export async function checkConfig(dir: string): Promise<string[]> {
  if (!fs.existsSync(dir)) return [noConfig(dir)]
  if (!fs.readdirSync(dir, { withFileTypes: true }).some((f) => f.isFile() && !f.name.startsWith('.')))
    return [`config directory ${dir} has no config files (haraka quickstart <domain> writes one)`]
  const problems: string[] = []
  const loader: ConfigLoader = createConfigLoader({ kind: 'directory', dir, watch: false }, quietLog())
  const step = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn()
    } catch (err) {
      problems.push(`${what}: ${(err as Error).message}`)
    }
  }
  await step('smtp.ini', async () => workerCount((await readSmtpConfig(loader)).main.nodes))
  await step('http.ini', () => loader.load('http.ini', httpSchema))
  await step('smtp.ini listeners', () => readListeners(loader))
  await step('services', () => readServices(loader))
  await step('plugins', async () => {
    const raw = (await loader.raw('plugins', 'binary')) as Buffer | null | undefined
    const file = renameV3Plugins(parsePluginsFile(raw ? raw.toString('utf8') : ''), () => undefined)
    const root = path.basename(dir) === 'config' ? path.dirname(dir) : dir
    const builtins = await builtinPlugins(dir, new Set(file.bindings.map((b) => b.plugin)))
    for (const binding of file.bindings)
      await step(`plugin ${binding.plugin}`, () =>
        resolvePlugin(binding, { root, builtins, fallbackDirs: [bundledPluginsDir] }),
      )
  })
  await loader.close()
  return problems
}

/** The operator token local tools send: http.ini `[admin] token`, else the install's `admin.token` file. */
export function adminTokenOf(dir: string, configured: string | null | undefined): string | null {
  return configured || readAdminToken(path.basename(dir) === 'config' ? path.dirname(dir) : dir)
}

/** Asks the running server's admin API (http.ini) for one id. */
export async function explainId(dir: string, id: string, io: CliIo): Promise<number> {
  const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, quietLog())
  const http = (await loader.load('http.ini', httpSchema)).current().value
  await loader.close()
  const host = http.main.host === '0.0.0.0' ? '127.0.0.1' : http.main.host
  const token = adminTokenOf(dir, http.admin.token)
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {}
  const res = await io.fetch(`http://${host}:${http.main.port}/api/v1/explain/${encodeURIComponent(id)}`, { headers })
  if (res.status === 404) {
    io.err(`no record of ${id}\n`)
    return 1
  }
  if (!res.ok) {
    io.err(`admin API answered ${res.status}\n`)
    return 1
  }
  io.out(await res.text())
  return 0
}

export interface McpIo extends CliIo {
  readonly input: NodeJS.ReadableStream
  readonly output: { write(text: string): unknown }
  readonly env: Readonly<Record<string, string | undefined>>
}

/**
 * `haraka mcp`: MCP over stdio for the running server's operator (no OAuth on stdio; credentials from the
 * environment). Bearer: `HARAKA_TOKEN`, else a session from `HARAKA_USER`/`HARAKA_PASSWORD`, else the admin token
 * (http.ini or `admin.token`; queue, health and explain only: the directory API needs an operator's session).
 */
export async function mcpCommand(args: readonly string[], io: McpIo): Promise<number> {
  const { values } = parseArgs({ args: [...args], options: { config: { type: 'string', short: 'c', default: '.' } } })
  const loader = createConfigLoader(
    { kind: 'directory', dir: configDir(path.resolve(values.config)), watch: false },
    quietLog(),
  )
  const http = (await loader.load('http.ini', httpSchema)).current().value
  await loader.close()
  const host =
    http.main.host === '0.0.0.0' ? '127.0.0.1' : http.main.host.includes(':') ? `[${http.main.host}]` : http.main.host
  const url = io.env.HARAKA_URL ?? `${http.main.tls ? 'https' : 'http'}://${host}:${http.main.port}`
  let token = io.env.HARAKA_TOKEN
  if (!token && io.env.HARAKA_USER && io.env.HARAKA_PASSWORD) {
    const res = await io.fetch(`${url}/auth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: io.env.HARAKA_USER, password: io.env.HARAKA_PASSWORD }),
    })
    if (!res.ok) {
      io.err(`[admin] sign-in as ${io.env.HARAKA_USER} failed: ${res.status}\n`)
      return 1
    }
    token = ((await res.json()) as { access_token: string }).access_token
  }
  token ||= adminTokenOf(configDir(path.resolve(values.config)), http.admin.token) ?? undefined
  // loaded on demand: only this command needs the MCP code
  const { runMcpStdio } = await import('@haraka/mcp')
  return runMcpStdio({
    url,
    ...(token ? { token } : {}),
    ...(io.env.HARAKA_USER ? { account: io.env.HARAKA_USER } : {}),
    input: io.input,
    output: io.output,
    errors: { write: io.err },
    fetch: io.fetch,
  })
}

/** The daemon: a single process (`nodes=0`), or a supervisor with N workers (00 §3.2.6). */
/** The running daemon: the server when single-process, null under a supervisor. */
export interface Daemon {
  readonly server: Server | null
  stop(): Promise<void>
}

export async function runDaemon(dir: string, log: Logger, script: string): Promise<Daemon> {
  const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, log)
  const main = (await readSmtpConfig(loader)).main
  const workers = workerCount(main.nodes)
  if (workers > 0 && !supervisedWorker()) {
    const root = path.basename(dir) === 'config' ? path.dirname(dir) : dir
    const shared = (await readServices(loader)).includes('store') ? await startSharedStore(loader, root, log) : null
    await loader.close()
    const sup = supervise({ workers, exec: script, args: ['-c', dir], drainMs: main.drain_timeout, log })
    process.on('SIGHUP', () => sup.reload())
    process.on('SIGUSR2', () => void sup.restart())
    return {
      server: null,
      async stop() {
        await sup.stop()
        await shared?.close()
      },
    }
  }
  await loader.close()
  const server = await createServer({ config: { dir, watch: true } })
  await server.listen()
  const unguard = guardProcess(log, undefined, server.services.find(metricsServiceRef))
  process.on('SIGHUP', () => void server.reload())
  process.send?.(WORKER_READY)
  // v3 restarted cluster workers on SIGUSR2; Node's default for it would end the process
  process.on('SIGUSR2', () => log.notice('SIGUSR2 ignored: a graceful restart needs smtp.ini nodes > 0'))
  return {
    server,
    async stop() {
      await server.drain(main.drain_timeout)
      await server.close()
      unguard.off()
    },
  }
}

/**
 * The daemon's last line of defence (00 §8 phase 1 exit check c). A promise a plugin dropped (rejected, never
 * awaited) is logged and the process keeps serving: nothing is left half-done by it. An uncaught exception may have
 * left any state broken, so it is logged and the process exits; the supervisor (nodes > 0) starts a fresh worker.
 */
export function guardProcess(
  log: Logger,
  exit: (code: number) => void = (code) => process.exit(code),
  metrics?: Metrics,
): { off(): void; rejected(reason: unknown): void; uncaught(err: Error): void } {
  const scoped = log.child({ origin: 'haraka' })
  const dropped = metrics?.counter(
    'unhandled_rejections_total',
    'Promises rejected with no handler (logged, not fatal)',
  )
  const rejected = (reason: unknown) => {
    dropped?.inc()
    scoped.crit(`unhandled rejection: ${String(reason)}`, reason instanceof Error ? reason : new Error(String(reason)))
  }
  const uncaught = (err: Error) => {
    scoped.crit(`uncaught exception, exiting: ${err.message}`, err)
    exit(1)
  }
  process.on('unhandledRejection', rejected)
  process.on('uncaughtException', uncaught)
  return {
    rejected,
    uncaught,
    off() {
      process.off('unhandledRejection', rejected)
      process.off('uncaughtException', uncaught)
    },
  }
}

/** A command's exit code, or the running daemon (`haraka -c <dir>`). */
export async function main(argv: readonly string[], io: CliIo = defaultIo): Promise<number | Daemon> {
  // subcommands of other packages take their own options
  if (argv[0] === 'auth') return runAuthCli(argv.slice(1), { out: io.out, err: io.err, stdin: readStdin })
  if (argv[0] === 'quickstart') {
    // loaded on demand: the daemon never needs the onboarding and DNS code
    const { runQuickstartCli } = await import('@haraka/bundle')
    return runQuickstartCli(argv.slice(1), { out: io.out, err: io.err })
  }
  if (argv[0] === 'mcp')
    return mcpCommand(argv.slice(1), { ...io, input: process.stdin, output: process.stdout, env: process.env })
  if (argv[0] === 'blob') {
    const r = await packCli(argv.slice(1))
    ;(r.code === 0 ? io.out : io.err)(`${r.output}\n`)
    return r.code
  }
  const v3Result = await v3.dispatch(argv, io)
  if (v3Result !== null) return v3Result
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      config: { type: 'string', short: 'c' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
      // v3 flags
      list: { type: 'boolean', short: 'l' },
      order: { type: 'boolean', short: 'o' },
      qlist: { type: 'boolean' },
      qstat: { type: 'boolean' },
      qunstick: { type: 'boolean' },
      repair: { type: 'boolean' },
    },
  })
  const dir = configDir(path.resolve(values.config ?? '.'))
  if (values.version) {
    io.out('haraka 4.0.0-dev.0\n')
    return 0
  }
  if (values.help) {
    io.out(`${USAGE}\n`)
    return 0
  }
  const [cmd, sub, arg] = positionals
  if (values.list) return v3.list(dir, io)
  if (values.order) return v3.order(dir, io)
  if (values.qlist) return v3.qlist(dir, io)
  if (values.qstat) return v3.qstat(dir, io)
  if (values.qunstick) return v3.qunstick(dir, cmd, io)
  if (cmd === 'config' && sub === 'check') {
    const problems = await checkConfig(dir)
    for (const p of problems) io.err(`${p}\n`)
    if (problems.length === 0) io.out(`config OK (${dir})\n`)
    return problems.length ? 1 : 0
  }
  if (cmd === 'explain' && sub !== undefined) return explainId(dir, sub, io)
  if (cmd === 'store' && sub === 'verify') return storeVerify(dir, positionals.slice(2), values.repair === true, io)
  if (cmd !== undefined) {
    io.err(`unknown command ${[cmd, sub, arg].filter(Boolean).join(' ')}\n${USAGE}\n`)
    return 2
  }
  // as v3: the server starts only with -c; no arguments print the usage
  if (values.config === undefined) {
    io.err(`${USAGE}\n`)
    return 2
  }
  // a missing directory would boot on defaults and die at its first file (the admin token), after making the queue
  if (!fs.existsSync(dir)) {
    io.err(`${noConfig(dir)}\n`)
    return 1
  }
  const log = createLogger({ sinks: [textSink((l) => io.out(`${l}\n`))], level: 'info' }, { scope: 'supervisor' })
  return runDaemon(dir, log, process.argv[1] ?? import.meta.filename)
}

/**
 * `haraka store verify`: the running server checks each account (UID/MODSEQ/quota/change-log invariants, blobs) and
 * the share index against the ACLs (SH15); `--repair` rewrites the index rows that differ. Exit 1 on what is left.
 */
export async function storeVerify(
  dir: string,
  accounts: readonly string[],
  repair: boolean,
  io: CliIo,
): Promise<number> {
  const query = new URLSearchParams(accounts.map((a): [string, string] => ['account', a]))
  if (repair) query.set('repair', 'true')
  const r = (await v3.admin(dir, io, `/store/verify?${query}`, 'POST')) as {
    accounts: number
    mail: { code: string; detail: string }[]
    index: { problems: { account: string; kind: string; object: string; detail: string }[]; repaired: boolean }
  }
  for (const p of r.mail) io.out(`mail ${p.code}: ${p.detail}\n`)
  for (const p of r.index.problems)
    io.out(`index ${p.account} ${p.kind} ${p.object || '-'}: ${p.detail}${r.index.repaired ? ' (repaired)' : ''}\n`)
  const left = r.mail.length + (r.index.repaired ? 0 : r.index.problems.length)
  io.out(`${r.accounts} accounts: ${left ? `${left} problems` : 'OK'}\n`)
  return left ? 1 : 0
}

/** SIGTERM and SIGINT drain the daemon (00 §3.2.6), then the process exits. */
export function stopOnSignals(daemon: Daemon, exit: (code: number) => void = (code) => process.exit(code)): void {
  const stop = () =>
    daemon.stop().then(
      () => exit(0),
      () => exit(1),
    )
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}

// the CLI entry runs only as its own process, which the coverage run does not measure
/* node:coverage ignore next 9 */
if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (r) => (typeof r === 'number' ? process.exit(r) : stopOnSignals(r)),
    (err: unknown) => {
      process.stderr.write(`[boot] ${(err as Error).stack ?? err}\n`)
      process.exit(1)
    },
  )
}
