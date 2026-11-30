import type { JmapPrincipal, JmapResponse } from '@haraka/jmap'
import { principalFromDirectory } from '@haraka/jmap'
import type { Cancellable } from '@haraka/core'
import { isObject } from '../protocol.ts'
import { type ToolContext, ToolError } from '../tools.ts'

/** `JmapServer.call`: the in-process JMAP method layer (one data path with JMAP's access checks, quotas, push). */
export interface JmapBackend {
  call(principal: JmapPrincipal, request: unknown, signal?: Cancellable): Promise<JmapResponse>
}

export const USING = {
  mail: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
  submission: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail', 'urn:ietf:params:jmap:submission'],
  calendars: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:calendars'],
  contacts: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:contacts'],
  sieve: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:sieve', 'urn:ietf:params:jmap:blob'],
} as const

export type Call = readonly [string, Record<string, unknown>, string]
export type Results = ReadonlyMap<string, Record<string, unknown>>

/** One account's JMAP session for a tool call. */
export interface Jmap {
  readonly accountId: string
  readonly principal: JmapPrincipal
  /**
   * Runs the calls; a method error becomes a ToolError. Results by call id: the first response of an id (implicit
   * calls, such as onSuccessUpdateEmail's Email/set, follow it under the same id).
   */
  run(using: readonly string[], calls: readonly Call[]): Promise<Results>
}

export function jmapFor(backend: JmapBackend, ctx: ToolContext): Jmap {
  const p = ctx.caller.principal
  const principal = p ? principalFromDirectory(p) : null
  if (!principal) throw new ToolError('this tool needs a mail account; the caller has none')
  return {
    accountId: principal.accountId,
    principal,
    async run(using, calls) {
      const res = await backend.call(
        principal,
        { using, methodCalls: calls.map(([n, a, id]) => [n, { accountId: principal.accountId, ...a }, id]) },
        ctx.signal,
      )
      const out = new Map<string, Record<string, unknown>>()
      for (const [name, args, id] of res.methodResponses) {
        if (name === 'error') {
          const e = args as { type?: string; description?: string }
          throw new ToolError(`${e.type ?? 'error'}${e.description ? `: ${e.description}` : ''}`)
        }
        if (!out.has(id)) out.set(id, args as Record<string, unknown>)
      }
      return out
    },
  }
}

export const get = (r: Results, id: string): Record<string, unknown> => r.get(id) ?? {}

/** The set errors of a /set response, as one message; null when everything succeeded. */
export function setErrors(result: Record<string, unknown>): string | null {
  const parts: string[] = []
  for (const key of ['notCreated', 'notUpdated', 'notDestroyed'])
    if (isObject(result[key]))
      for (const [id, e] of Object.entries(result[key] as Record<string, { type?: string; description?: string }>))
        parts.push(`${id}: ${e.type}${e.description ? ` (${e.description})` : ''}`)
  return parts.length ? parts.join('; ') : null
}
