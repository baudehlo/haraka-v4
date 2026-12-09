import path from 'node:path'
import { parseArgs } from 'node:util'
import { createConfigLoader } from '@haraka/config/schema'
import { createLogger, type Logger } from '@haraka/core'
import {
  admin,
  adminTokenOf,
  type CliCommand,
  type CliIo,
  configDir,
  httpSchema,
  type SuiteCommand,
  usageFor,
  wantsHelp,
} from 'haraka/extension'

export const SUITE_USAGE = `  haraka mcp [-c <dir>]           MCP operator tools over stdio for the running server (HARAKA_TOKEN, or
                                  HARAKA_USER and HARAKA_PASSWORD of an operator)
  haraka auth -c <dir> <command>  users, domains, aliases, passwords (haraka auth help)
  haraka blob verify|repair|rebuild <dir>   the blob pack store
  haraka store verify [--repair] [account...] [-c <dir>]   accounts and the share index of the running server
  haraka store retention [--dry-run] [-c <dir>]   run the retention policies now (retention.ini enabled)
  haraka store export <login> [-c <dir>]   export a principal's mail, calendars and contacts to the archive
  haraka quickstart <domain>      write a working suite install (haraka quickstart --help)`

const MCP_USAGE = `usage: haraka mcp [-c <dir>]

MCP operator tools over stdio for the running server named by <dir>/http.ini (HARAKA_URL overrides it).
Credentials: HARAKA_TOKEN, else a session from HARAKA_USER and HARAKA_PASSWORD of an operator, else the admin
token (queue, health and explain only).
`

const quietLog = (): Logger => createLogger({ sinks: [], level: 'emerg' }, { scope: 'config' })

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
  if (wantsHelp(args)) {
    io.out(usageFor(io, MCP_USAGE))
    return 0
  }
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

/**
 * `haraka store verify`: the running server checks each account (UID/MODSEQ/quota/change-log invariants, blobs) and
 * the share index against the ACLs; `--repair` rewrites the index rows that differ. Exit 1 on what is left.
 */
export async function storeVerify(
  dir: string,
  accounts: readonly string[],
  repair: boolean,
  io: CliIo,
): Promise<number> {
  const query = new URLSearchParams(accounts.map((a): [string, string] => ['account', a]))
  if (repair) query.set('repair', 'true')
  const r = (await admin(dir, io, `/store/verify?${query}`, 'POST')) as {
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

/** `haraka store retention [--dry-run]`: one run now, reported per account and mailbox. Exit 1 on errors. */
export async function storeRetention(dir: string, dryRun: boolean, io: CliIo): Promise<number> {
  const r = (await admin(dir, io, '/retention/runs', 'POST', { dryRun })) as {
    accounts: number
    messages: number
    bytes: number
    archived: number
    held: number
    tombstones: number
    items: { account: string; mailbox: string; messages: number }[]
    errors: string[]
  }
  for (const i of r.items) io.out(`${i.account} ${i.mailbox}: ${i.messages}\n`)
  for (const e of r.errors) io.out(`error ${e}\n`)
  io.out(
    `${dryRun ? 'would delete' : 'deleted'} ${r.messages} messages (${r.bytes} bytes) in ${r.accounts} accounts; ` +
      `${r.archived} archived, ${r.held} accounts held, ${r.tombstones} tombstones trimmed\n`,
  )
  return r.errors.length ? 1 : 0
}

/** `haraka store export <login>`: starts the export and prints where it is written; the admin API reports progress. */
export async function storeExport(dir: string, principal: string, io: CliIo): Promise<number> {
  const r = (await admin(dir, io, '/retention/exports', 'POST', { principal })) as { id: string; location: string }
  io.out(`export ${r.id} started: ${r.location} (GET /api/v1/retention/exports/${r.id})\n`)
  return 0
}

const STORE_USAGE =
  'usage: haraka store verify [--repair] [account...] | retention [--dry-run] | export <login> [-c <dir>]\n'

/** `haraka store verify|retention|export`. */
const storeCommand: CliCommand = async (args, io) => {
  if (wantsHelp(args)) {
    io.out(usageFor(io, STORE_USAGE))
    return 0
  }
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      config: { type: 'string', short: 'c' },
      repair: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
    },
  })
  const [sub, ...rest] = positionals
  const dir = configDir(path.resolve(values.config ?? '.'))
  if (sub === 'verify') return storeVerify(dir, rest, values.repair === true, io)
  if (sub === 'retention' && rest.length === 0) return storeRetention(dir, values['dry-run'] === true, io)
  if (sub === 'export' && rest.length === 1) return storeExport(dir, rest[0] as string, io)
  io.err(usageFor(io, STORE_USAGE))
  return 2
}

/** The suite's subcommands of `haraka`. */
export const suiteCommands: Readonly<Record<SuiteCommand, CliCommand>> = {
  // each command loads its package on demand: `haraka --version` and the daemon load none of them
  auth: async (args, io) =>
    (await import('@haraka/auth')).runAuthCli(args, { command: io.command ?? 'haraka', out: io.out, err: io.err }),
  quickstart: async (args, io) => (await import('@haraka/bundle')).runQuickstartCli(args, io),
  mcp: (args, io) => mcpCommand(args, { ...io, input: process.stdin, output: process.stdout, env: process.env }),
  blob: async (args, io) => {
    const r = await (await import('@haraka/blob-pack')).packCli(args)
    ;(r.code === 0 ? io.out : io.err)(`${r.output}\n`)
    return r.code
  },
  store: storeCommand,
}

/** The `haraka` CLI with the suite (`haraka`'s own bin hands over to this one when haraka-suite is installed). */
