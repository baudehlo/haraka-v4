import type { ServerInfo, Session, Transaction } from './context.ts'
import type { DecidedBy, Decision } from './decision.ts'
import type {
  DecideHookName,
  HookArgs,
  HookDecision,
  HookMap,
  HookValue,
  ObserveHookName,
  ProvideHookName,
  TransformHookName,
} from './hooks.ts'
import type { FindingsView } from './plugin.ts'
import type { ChainPlan } from './scope.ts'
import type { MaybePromise } from './util.ts'

/**
 * The state a protocol engine hands the kernel for each ctx name; the kernel builds per-plugin contexts from it.
 * Augmented alongside CtxMap.
 */
export interface TargetMap {
  server: ServerInfo
  session: Session
  transaction: Transaction
}

export type HookTarget<N extends keyof HookMap> = HookMap[N] extends { ctx: infer X extends keyof TargetMap }
  ? TargetMap[X]
  : never

export interface DecideOutcome<N extends DecideHookName> {
  /** Undefined: nobody decided; the protocol applies the phase default. */
  readonly decision: HookDecision<N> | undefined
  readonly decidedBy: DecidedBy | null
  readonly findings: FindingsView
}

export interface ProvideOutcome<N extends ProvideHookName> {
  readonly value: HookValue<N> | undefined
  readonly decision: HookDecision<N> | undefined
  readonly decidedBy: DecidedBy | null
}

export interface TransformOutcome<N extends TransformHookName> {
  readonly value: HookValue<N>
  readonly decision: HookDecision<N> | undefined
  readonly decidedBy: DecidedBy | null
}

/**
 * What a protocol session calls. Chains are flattened per listener and scope group at boot. A call returns
 * synchronously when every handler did (the sync fast path) and a promise otherwise. Each decide/provide/transform call
 * runs under the phase deadline; `deny` and the policy run inside `decide`.
 */
export interface HookKernel {
  decide<N extends DecideHookName>(hook: N, target: HookTarget<N>, ...args: HookArgs<N>): MaybePromise<DecideOutcome<N>>
  provide<N extends ProvideHookName>(
    hook: N,
    target: HookTarget<N>,
    ...args: HookArgs<N>
  ): MaybePromise<ProvideOutcome<N>>
  transform<N extends TransformHookName>(
    hook: N,
    target: HookTarget<N>,
    value: HookValue<N>,
    ...args: HookArgs<N>
  ): MaybePromise<TransformOutcome<N>>
  /** Blocking observe hooks resolve when every handler settled; others return at once and run after the reply is written. */
  observe<N extends ObserveHookName>(hook: N, target: HookTarget<N>, ...args: HookArgs<N>): MaybePromise<void>
  /** Runs registered undo steps for a rejected, tempfailed or reset transaction. */
  undo(target: Transaction, reason: Decision | 'rset'): Promise<void>
  plans(): readonly ChainPlan[]
}
