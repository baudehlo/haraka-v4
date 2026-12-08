import path from 'node:path'
import { parseArgs } from 'node:util'
import { createConfigLoader } from '@haraka/config/schema'
import { createLogger, type Logger } from '@haraka/core'
import { admin, adminTokenOf, type CliCommand, type CliIo, configDir, httpSchema } from 'haraka/extension'

export const SUITE_USAGE = `  haraka mcp [-c <dir>]           MCP operator tools over stdio for the running server (HARAKA_TOKEN, or
                                  HARAKA_USER and HARAKA_PASSWORD of an operator)
  haraka auth -c <dir> <command>  users, domains, aliases, passwords (haraka auth help)
  haraka blob verify|repair|rebuild <dir>   the blob pack store
  haraka store verify [--repair] [account...] [-c <dir>]   accounts and the share index of the running server
  haraka quickstart <domain>      write a working suite install (haraka quickstart --help)`

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '')
}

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

/** `haraka store verify [--repair] [account...] [-c <dir>]`. */
const storeCommand: CliCommand = async (args, io) => {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { config: { type: 'string', short: 'c' }, repair: { type: 'boolean' } },
  })
  const [sub, ...accounts] = positionals
  if (sub !== 'verify') {
    io.err(`usage: haraka store verify [--repair] [account...] [-c <dir>]\n`)
    return 2
  }
  return storeVerify(configDir(path.resolve(values.config ?? '.')), accounts, values.repair === true, io)
}

/** The suite's subcommands of `haraka`. */
export const suiteCommands: Readonly<Record<string, CliCommand>> = {
  // each command loads its package on demand: `haraka --version` and the daemon load none of them
  auth: async (args, io) =>
    (await import('@haraka/auth')).runAuthCli(args, { out: io.out, err: io.err, stdin: readStdin }),
  quickstart: async (args, io) => (await import('@haraka/bundle')).runQuickstartCli(args, { out: io.out, err: io.err }),
  mcp: (args, io) => mcpCommand(args, { ...io, input: process.stdin, output: process.stdout, env: process.env }),
  blob: async (args, io) => {
    const r = await (await import('@haraka/blob-pack')).packCli(args)
    ;(r.code === 0 ? io.out : io.err)(`${r.output}\n`)
    return r.code
  },
  store: storeCommand,
}

/** The `haraka` CLI with the suite (`haraka`'s own bin hands over to this one when haraka-suite is installed). */
