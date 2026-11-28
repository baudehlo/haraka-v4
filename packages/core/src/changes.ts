import type { PluginName } from './ids.ts'
import type { HookName } from './hooks.ts'

/**
 * One transaction change (00 §3.2.4). Paths are RFC 6901 JSON pointers into the MTA Hooks message shape
 * (`/envelope/from`, `/envelope/to/2`, `/message/headers/0`, `/session/relaying`), so the log doubles as the JSON-patch
 * an out-of-process plugin returns and as the DKIM2 per-hop change record.
 */
export interface ChangeLogEntry {
  readonly seq: number
  readonly plugin: PluginName | 'core'
  readonly hook: HookName
  readonly op: 'add' | 'remove' | 'replace'
  readonly path: string
  readonly before?: unknown
  readonly after?: unknown
  readonly at: number
}

export interface ChangeLog {
  readonly entries: readonly ChangeLogEntry[]
  since(seq: number): readonly ChangeLogEntry[]
}
