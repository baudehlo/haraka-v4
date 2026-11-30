import type { MilterSpec, MilterStage, PolicyDelegationSpec, StandardSchemaIssue, StandardSchemaV1 } from '@haraka/core'
import { schema } from '@haraka/config'

const MILTER_STAGES: readonly MilterStage[] = ['connect', 'ehlo', 'mail', 'rcpt', 'data']

const milterSection = schema({
  socket: 'string',
  stages: 'list=connect,ehlo,mail,rcpt,data',
  timeout_ms: { type: 'int', default: 10_000, min: 1 },
  on_error: 'enum:tempfail|continue=tempfail',
})

const policySection = schema({
  socket: 'string',
  stage: 'enum:mail|rcpt|data=rcpt',
  timeout_ms: { type: 'int', default: 10_000, min: 1 },
  on_error: 'enum:tempfail|continue=tempfail',
})

/** `external.ini`: one `[milter.<name>]`, `[policy.<name>]` or `[mtahooks.<label>]` section per external plugin, in file order. */
export interface ExternalConfig {
  readonly milters: readonly MilterSpec[]
  readonly policies: readonly PolicyDelegationSpec[]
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
  for (const i of r.issues) issues.push({ message: `[${name}] ${i.message}`, path: [name, ...(i.path ?? [])] })
  return undefined
}

async function parse(raw: unknown): Promise<{ value: ExternalConfig } | { issues: Issues }> {
  const issues: Issues = []
  const milters: MilterSpec[] = []
  const policies: PolicyDelegationSpec[] = []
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
    } else issues.push({ message: `unknown section [${key}]`, path: [key] })
  }
  return issues.length ? { issues } : { value: { milters, policies } }
}

export const externalConfigSchema: StandardSchemaV1<unknown, ExternalConfig> = {
  '~standard': { version: 1, vendor: 'haraka-external', validate: parse },
}

export const EXTERNAL_INI = 'external.ini'
