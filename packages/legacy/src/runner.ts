import type { Decision, OnError, PluginName } from '@haraka/core'
import type { LegacyVerdict, ReplyTable, RespondHook } from '@haraka/smtp'

/** haraka-constants numeric values (`cont` = 900, `ok` = 906, ...). Kept numeric: v3 plugins compare them with `===`. */
export type RetvalNumber = number

/** v3 `next(retval, msg)`: msg is a string, a multi-line array, or a haraka-dsn DSN object. */
export type LegacyNext = (retval?: RetvalNumber, msg?: unknown) => void

export interface LegacyPluginInstance {
  readonly name: string
  /** Seconds; v3 meaning and log text (`plugin timeout`). 0 = none. */
  timeout: number
  readonly [method: string]: unknown
}

export interface ChainItem {
  readonly plugin: LegacyPluginInstance
  readonly method: string
  readonly priority: number
}

/** The object a chain runs on: a Connection, an HMailItem, the server or the logger (01 §10 C2). */
export interface LegacyHookTarget {
  logdebug(...args: unknown[]): unknown
  loginfo(...args: unknown[]): unknown
  logerror(...args: unknown[]): unknown
  logcrit(...args: unknown[]): unknown
  state?: number
  transaction?: { readonly notes: { skip_plugins?: string[] } } | null
}

export interface LegacyResult {
  /** The hook whose `<hook>_respond` applies; differs from the started hook after HOOK_NEXT. */
  readonly hook: string
  readonly retval: RetvalNumber
  readonly msg: unknown
  /** The plugin whose verdict ended the chain; null when every hook continued. */
  readonly plugin: PluginName | null
  readonly method: string | null
  /** Set when the verdict came from a crash or a timeout, for decidedBy. */
  readonly failure?: 'throw' | 'reject' | 'timeout'
}

export interface LegacyRunnerOptions {
  /** Per plugin (00 §9.1): `tempfail` default, `continue` restores v3's CONT on a sync throw or rejection. */
  readonly onError: (plugin: string) => OnError
  readonly wouldLog: (level: number) => boolean
}

/**
 * A port of v3 plugins.js run_hooks / run_next_hook (00 §5.1, trial build `legacy/src/runner.ts`): ordered chains,
 * the `deny` detour, HOOK_NEXT, `skip_plugins`, a second `next()` ignored, late callbacks dropped after disconnect,
 * one timer per chain armed only when a hook goes async. Legacy chains are serial per connection.
 *
 * `run` is sync-aware: it returns the result directly when every hook called next() before returning, and a promise
 * only otherwise (05 §4.1).
 */
export interface LegacyHookRunner {
  register(hook: string, plugin: LegacyPluginInstance, method: string, priority?: unknown): void
  chain(hook: string): readonly ChainItem[]
  /** Null: the chain was dropped (client disconnected, or a required hook cancelled it). */
  run(hook: string, target: LegacyHookTarget, params?: unknown): LegacyResult | null | Promise<LegacyResult | null>
}

/** The one translation point from `{retval, msg}` to a v4 decision (02 §4.4), through the reply table. */
export interface LegacyDecisionMapper {
  readonly table: ReplyTable
  toDecision(hook: RespondHook, result: LegacyResult, context: { readonly rcpt?: string }): Decision | undefined
  verdictName(retval: RetvalNumber): LegacyVerdict | 'STOP' | 'UNKNOWN'
}
