import type { AuthIdentity, RemoteInfo, TlsInfo } from './context.ts'
import type { Decision, DecisionOf, EnhancedStatus, FindingRef } from './decision.ts'
import type { Address, Recipient } from './envelope.ts'
import type { OnError } from './error-policy.ts'
import type { DecideHookName, HookCtx, PluginHooks } from './hooks.ts'
import type { PluginName } from './ids.ts'
import type { Logger } from './log.ts'
import type { HeaderView, MessageBody } from './message.ts'
import type { ExtensionPoint, ExtensionPointBinding, ServiceRef, Services } from './services.ts'
import type { StandardSchemaV1 } from './standard-schema.ts'
import type { MaybePromise } from './util.ts'

/**
 * A plugin's config file and its schema. The daemon reads `file` (ini/json/yaml) from the config dir; library mode
 * passes the same shape as a plain object (00 §9.5). Precedence: env > file > schema defaults.
 */
export interface PluginConfigSpec<C> {
  readonly file: string
  readonly schema: StandardSchemaV1<unknown, C>
}

export interface SetupEnv<C> {
  /** Scope marker `boot`, origin = the plugin. */
  readonly log: Logger
  readonly config: Readonly<C>
  readonly services: Services
  /** Aborts on shutdown. */
  readonly signal: AbortSignal
  provideService<T>(ref: ServiceRef<T>, impl: T): void
  /** The API another plugin published; only for plugins listed in `extends`. */
  extensionPoint<T>(point: ExtensionPoint<T>): T
  /** Runs on shutdown after drain, in reverse setup order. */
  onShutdown(step: () => MaybePromise<void>): void
  /** Runs after each successful config reload with the new snapshot. */
  onReload(step: (config: Readonly<C>) => MaybePromise<void>): void
}

interface PluginCommon<C> {
  readonly name: string
  readonly version?: string
  readonly config?: PluginConfigSpec<C>
  /**
   * Plugins whose extension points this one adds to. Core runs their `provides` first, then this plugin's setup, then
   * theirs (Backstage: modules initialise before the plugin they extend).
   */
  readonly extends?: readonly string[]
  /** Extension points this plugin publishes. */
  readonly provides?: readonly ExtensionPointBinding[]
  setup?(env: SetupEnv<C>): MaybePromise<void>
  /** Overridable per binding in config/plugins (`on_error=continue`). */
  readonly on_error?: OnError
  /** Per-hook budget inside the phase deadline; defaults to the phase's. */
  readonly timeout_ms?: number
}

export interface PluginDefinition<C = unknown> extends PluginCommon<C> {
  readonly kind: 'plugin'
  readonly hooks?: PluginHooks<C>
}

export const definePlugin = <C = Record<string, never>>(
  def: Omit<PluginDefinition<C>, 'kind'>,
): PluginDefinition<C> => ({ ...def, kind: 'plugin' })

export type FindingValue = string | number | boolean | null | readonly string[]
export type Findings = Readonly<Record<string, FindingValue>>

/**
 * What a check can declare it needs; core skips, delays or reorders checks on it, and builds `run`'s input from it.
 * Packages augment it (`@haraka/message-index` adds `mime`).
 */
export interface NeedMap {
  'remote.ip': RemoteInfo['ip']
  'remote.host': RemoteInfo['host']
  helo: string
  tls: TlsInfo | null
  auth: AuthIdentity | null
  'envelope.mailFrom': Address
  'envelope.rcpts': readonly Recipient[]
  headers: HeaderView
  body: MessageBody
}

export type NeedKey = keyof NeedMap & string
type InputName<K extends string> = K extends `${string}.${infer Last}` ? Last : K

/** `needs: ['remote.ip', 'envelope.mailFrom']` gives `run(ctx, { ip, mailFrom })`. */
export type NeedsInput<K extends NeedKey> = { readonly [P in K as InputName<P>]: NeedMap[P] }

export type PolicyVerb = 'accept' | 'reject' | 'tempfail' | 'disconnect' | 'discard' | 'quarantine' | 'ignore'

/** The ini form: `reject`, `reject 550 5.7.23`, `reject 550 5.7.23 SPF failed`, `tempfail 451 4.7.24`. */
export type PolicyActionString = PolicyVerb | `${PolicyVerb} ${string}`

export interface PolicyAction {
  readonly verb: PolicyVerb
  readonly code?: number
  readonly enhanced?: EnhancedStatus
  readonly text?: string
}

type FindingRuleKey<F extends Findings> = {
  [K in keyof F & string]: F[K] extends string | number | boolean ? `${K}=${F[K]}` : `${K}=${string}`
}[keyof F & string]

/**
 * Shipped default verdicts, keyed `finding=value` (00 §9.2). The operator overrides any of them in the plugin's ini
 * `[policy]` section with the same keys. No rule language beyond equality.
 */
export type PolicyDefaults<F extends Findings> = { readonly [K in FindingRuleKey<F>]?: PolicyActionString }

export interface FindingsView {
  /** One check's findings for the current transaction (or session), across phases so far. */
  of<F extends Findings>(check: CheckDefinition<F, never, unknown> | PluginName | string): Partial<F> | undefined
  all(): ReadonlyMap<PluginName, Findings>
  refs(): readonly FindingRef[]
}

/** A declarative skip condition: core evaluates it without calling the check, and external checks can declare it. */
export interface CheckWhen {
  readonly relaying?: boolean
  readonly tls?: boolean
  readonly authenticated?: boolean
  /** `{ 'spf.mfrom': 'none' }`: the other check's finding must equal one of the values. */
  readonly findings?: Readonly<Record<`${string}.${string}`, FindingValue | readonly FindingValue[]>>
}

/**
 * The phases a check can attach to; its findings feed that phase's policy. Checks of one phase run in parallel under
 * the phase deadline (00 §4.1).
 */
export type CheckPhase = DecideHookName

export interface CheckDefinition<
  F extends Findings,
  Need extends NeedKey = never,
  C = unknown,
  P extends CheckPhase = CheckPhase,
> extends PluginCommon<C> {
  readonly kind: 'check'
  readonly phase: P
  readonly needs: readonly Need[]
  readonly when?: CheckWhen | ((ctx: HookCtx<P, C>) => boolean)
  /** Optional schema of F: used for docs, JSON Schema export and validating out-of-process findings. */
  readonly findings?: StandardSchemaV1<unknown, F>
  readonly defaults?: PolicyDefaults<F>
  /** Returns findings only, never a verdict. They land in `results` under the check's name. */
  run(ctx: HookCtx<P, C>, input: NeedsInput<Need>): MaybePromise<F>
  /** The optional code policy hook (00 §9.2): sees this check's findings and all others; runs after the ini rules matched nothing. */
  policy?(
    ctx: HookCtx<P, C>,
    findings: F,
    all: FindingsView,
  ): MaybePromise<
    DecisionOf<'accept' | 'reject' | 'tempfail' | 'disconnect' | 'discard' | 'quarantine'> | undefined | void
  >
}

export const defineCheck = <
  F extends Findings,
  Need extends NeedKey = never,
  C = Record<string, never>,
  P extends CheckPhase = CheckPhase,
>(
  def: Omit<CheckDefinition<F, Need, C, P>, 'kind'>,
): CheckDefinition<F, Need, C, P> => ({ ...def, kind: 'check' })

/** A phase-wide code policy that sees every check's findings (karma-style scoring). Runs after per-check rules. */
export interface PolicyDefinition<C = unknown, P extends CheckPhase = CheckPhase> extends PluginCommon<C> {
  readonly kind: 'policy'
  readonly phases: readonly P[]
  decide(
    ctx: HookCtx<P, C>,
    findings: FindingsView,
    proposed: Decision | undefined,
  ): MaybePromise<Decision | undefined | void>
}

export const definePolicy = <C = Record<string, never>, P extends CheckPhase = CheckPhase>(
  def: Omit<PolicyDefinition<C, P>, 'kind'>,
): PolicyDefinition<C, P> => ({
  ...def,
  kind: 'policy',
})

// `any`: the loader holds definitions with unrelated config and finding types; handler parameters are contravariant,
// so `unknown` would reject every concrete definition.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type AnyPluginDefinition =
  PluginDefinition<any> | CheckDefinition<any, any, any, any> | PolicyDefinition<any, any>
/* eslint-enable @typescript-eslint/no-explicit-any */
