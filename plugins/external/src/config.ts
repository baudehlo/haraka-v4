import type {
  ExternalPluginSpec,
  ExternalTransport,
  Grant,
  MilterSpec,
  MilterStage,
  MtaHooksStage,
  PolicyDelegationSpec,
  StandardSchemaIssue,
  StandardSchemaV1,
  Subscription,
} from '@haraka/core'
import { type Infer, schema } from '@haraka/config/schema'

const MILTER_STAGES: readonly MilterStage[] = ['connect', 'ehlo', 'mail', 'rcpt', 'data']

export const milterSection = schema({
  socket: 'string',
  stages: 'list=connect,ehlo,mail,rcpt,data',
  timeout_ms: { type: 'int', default: 10_000, min: 1 },
  on_error: 'enum:tempfail|continue=tempfail',
})

export const policySection = schema({
  socket: 'string',
  stage: 'enum:mail|rcpt|data=rcpt',
  timeout_ms: { type: 'int', default: 10_000, min: 1 },
  on_error: 'enum:tempfail|continue=tempfail',
})

const MTA_HOOKS_STAGES: readonly MtaHooksStage[] = ['connect', 'ehlo', 'mail', 'rcpt', 'data']

export const mtaHooksShape = {
  discovery: 'string?',
  registration: 'string?',
  socket: 'string?',
  command: 'string?',
  allow_fs_read: 'list=',
  allow_fs_write: 'list=',
  restart: 'enum:never|on-failure|always=on-failure',
  token: 'secret?',
  cert: 'string?',
  key: 'string?',
  ca: 'list=',
  allow_origins: 'list=',
  stages: 'list=data',
  properties: 'list=/session,/envelope,/message,/senderAuth',
  filter: 'string?',
  on_failure: 'enum:continue|tempfail=continue',
  timeout_ms: { type: 'int', default: 5000, min: 1 },
  name: 'string?',
} as const
const mtaHooksSection = schema(mtaHooksShape)
type MtaHooksSection = Infer<typeof mtaHooksShape>

/** `grant[] = /path [values=a|b] [max=N] [relax]`, one line per grant. */
export function parseGrant(line: string): Grant {
  const [path = '', ...opts] = line.trim().split(/\s+/)
  if (!path.startsWith('/')) throw new Error(`grant '${line}': a grant starts with a property path`)
  let grant: Grant = { path }
  for (const opt of opts) {
    const [k, v = ''] = opt.split('=')
    if (k === 'relax' && v === '') grant = { ...grant, relax: true }
    else if (k === 'values' && v !== '') grant = { ...grant, values: v.split('|') }
    else if (k === 'max' && /^\d+$/.test(v)) grant = { ...grant, max: Number(v) }
    else throw new Error(`grant '${line}': unknown option '${opt}'`)
  }
  return grant
}

function transportOf(v: MtaHooksSection): ExternalTransport {
  if (v.command !== null) {
    if (v.socket !== null || v.discovery !== null || v.registration !== null)
      throw new Error('command excludes socket, discovery and registration')
    return {
      type: 'spawn',
      command: v.command.split(/\s+/).filter(Boolean),
      allow: { fsRead: v.allow_fs_read.filter(Boolean), fsWrite: v.allow_fs_write.filter(Boolean) },
      restart: v.restart,
    }
  }
  if (v.socket !== null) {
    if (v.discovery !== null || v.registration !== null) throw new Error('socket excludes discovery and registration')
    return { type: 'unix', path: v.socket.replace(/^unix:/, '') }
  }
  if ((v.discovery === null) === (v.registration === null))
    throw new Error('needs one of discovery, registration, socket or command')
  const auth =
    v.token !== null
      ? { type: 'bearer' as const, token: v.token }
      : v.cert !== null && v.key !== null
        ? { type: 'client-cert' as const, cert: v.cert, key: v.key }
        : null
  if (auth === null) throw new Error('an HTTP scanner needs token, or cert and key (draft §4.3)')
  return {
    type: 'http',
    ...(v.discovery === null ? {} : { discovery: v.discovery }),
    ...(v.registration === null ? {} : { registration: v.registration }),
    auth,
    allowOrigins: v.allow_origins.filter(Boolean),
    ca: v.ca.filter(Boolean),
  }
}

/** `ExternalPluginSpec` plus the MTA instance name sent at registration (§4.1 `name`; default config/me). */
export interface MtaHooksSpec extends ExternalPluginSpec {
  readonly mtaName: string | null
}

/** One `[mtahooks.<label>]` section: one registration with one subscription. */
function mtaHooksSpec(label: string, v: MtaHooksSection, grants: readonly string[]): MtaHooksSpec {
  if (!/^[A-Za-z0-9_:-]{1,64}$/.test(label) || label === 'mta')
    throw new Error('the label must be 1-64 of A-Z a-z 0-9 - _ : and not mta')
  const bad = v.stages.filter((s) => !MTA_HOOKS_STAGES.includes(s as MtaHooksStage))
  if (bad.length) throw new Error(`unsupported stages ${bad.join(', ')}`)
  const subscription: Subscription = {
    stages: v.stages as MtaHooksStage[],
    filter: v.filter === null ? null : JSON.parse(v.filter),
    properties: v.properties.filter(Boolean),
    grants: grants.map(parseGrant),
    onFailure: v.on_failure,
  }
  return {
    label,
    transport: transportOf(v),
    serialization: 'application/json',
    timeoutMs: v.timeout_ms,
    subscriptions: [subscription],
    mtaName: v.name,
  }
}

/** `external.ini`: one `[milter.<name>]`, `[policy.<name>]` or `[mtahooks.<label>]` section per external plugin, in file order. */
export interface ExternalConfig {
  readonly milters: readonly MilterSpec[]
  readonly policies: readonly PolicyDelegationSpec[]
  readonly mtahooks: readonly MtaHooksSpec[]
}

type Issues = StandardSchemaIssue[]

async function section<T>(
  s: StandardSchemaV1<unknown, T>,
  name: string,
  value: unknown,
  issues: Issues,
): Promise<T | undefined> {
  const r = await s['~standard'].validate(value)
  if (r.issues === undefined) return r.value
  for (const i of r.issues) issues.push({ message: `[${name}] ${i.message}`, path: [name] })
  return undefined
}

async function parse(raw: unknown): Promise<{ value: ExternalConfig } | { issues: Issues }> {
  const issues: Issues = []
  const milters: MilterSpec[] = []
  const policies: PolicyDelegationSpec[] = []
  const mtahooks: MtaHooksSpec[] = []
  for (const [key, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const dot = key.indexOf('.')
    const kind = dot < 0 ? key : key.slice(0, dot)
    const name = key.slice(dot + 1)
    if (kind === 'main' || (kind === 'policy' && dot < 0)) continue
    if (dot <= 0 || name === '') {
      issues.push({ message: `unknown section [${key}]`, path: [key] })
      continue
    }
    if (kind === 'milter') {
      const v = await section(milterSection, key, value, issues)
      if (v === undefined) continue
      const bad = v.stages.filter((s) => !MILTER_STAGES.includes(s as MilterStage))
      if (bad.length) issues.push({ message: `[${key}] unknown stages ${bad.join(', ')}`, path: [key, 'stages'] })
      else milters.push({ name, ...v, stages: v.stages as MilterStage[] })
    } else if (kind === 'policy') {
      const v = await section(policySection, key, value, issues)
      if (v !== undefined) policies.push({ name, ...v })
    } else if (kind === 'mtahooks') {
      const { grant, ...rest } = (value ?? {}) as { grant?: unknown }
      const v = await section(mtaHooksSection, key, rest, issues)
      if (v === undefined) continue
      try {
        mtahooks.push(
          mtaHooksSpec(name, v, Array.isArray(grant) ? grant.map(String) : grant === undefined ? [] : [String(grant)]),
        )
      } catch (err) {
        issues.push({ message: `[${key}] ${(err as Error).message}`, path: [key] })
      }
    } else issues.push({ message: `unknown section [${key}]`, path: [key] })
  }
  return issues.length ? { issues } : { value: { milters, policies, mtahooks } }
}

export const externalConfigSchema: StandardSchemaV1<unknown, ExternalConfig> = {
  '~standard': { version: 1, vendor: 'haraka-external', validate: parse },
}

export const EXTERNAL_INI = 'external.ini'
