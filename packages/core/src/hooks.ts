import type { CtxMap, CtxName, AuthIdentity } from './context.ts'
import type { Action, DecisionOf, RecordedDecision } from './decision.ts'
import type { Address, EsmtpParams, Recipient } from './envelope.ts'
import type { LogRecord } from './log.ts'
import type { TlsCredentials } from './services.ts'
import type { MaybePromise } from './util.ts'

/**
 * 00 §4.1. `check` is not a HookMap kind: checks attach to a `decide` hook's phase through `defineCheck` and return
 * findings, which the policy turns into that phase's decision.
 */
export type HookKind = 'decide' | 'provide' | 'transform' | 'check' | 'observe'

/**
 * The shape every HookMap entry has.
 * - decide: series, first decision wins.
 * - provide: series, first value (or decision) wins; `value` is what is provided.
 * - transform: series, each handler gets the previous `value` and may return a new one; `undefined` keeps it.
 * - observe: after the reply is written; errors logged; never delays the protocol. `blocking` observe hooks are
 *   awaited before the session moves on (v3 `connect_init`, `reset_transaction`, `quit`, init hooks) but still
 *   cannot change the outcome.
 */
export interface HookSpec {
  readonly kind: Exclude<HookKind, 'check'>
  readonly ctx: CtxName
  readonly args: readonly unknown[]
  /** The decisions a handler may return. `never` for observe and transform-without-veto. */
  readonly decisions: Action
  readonly value: unknown
  readonly blocking?: boolean
}

export interface DecideSpec<Ctx extends CtxName, Args extends readonly unknown[], D extends Action> {
  kind: 'decide'
  ctx: Ctx
  args: Args
  decisions: D
  value: never
}
export interface ProvideSpec<Ctx extends CtxName, Args extends readonly unknown[], V, D extends Action = never> {
  kind: 'provide'
  ctx: Ctx
  args: Args
  decisions: D
  value: V
}
export interface TransformSpec<Ctx extends CtxName, V, Args extends readonly unknown[] = [], D extends Action = never> {
  kind: 'transform'
  ctx: Ctx
  args: Args
  decisions: D
  value: V
}
export interface ObserveSpec<Ctx extends CtxName, Args extends readonly unknown[], Blocking extends boolean = false> {
  kind: 'observe'
  ctx: Ctx
  args: Args
  decisions: never
  value: never
  blocking: Blocking
}

export type Refuse = 'reject' | 'tempfail' | 'disconnect'
export type Verdict = 'accept' | Refuse

/** Returned by the `queue` and `queue_outbound` providers; becomes `250 <text>` and the queue_ok argument. */
export interface QueueReceipt {
  /** e.g. the downstream server's queue id, or the v4 queue id. */
  readonly id: string
  readonly text?: string
}

export interface BodyPartInfo {
  readonly contentType: string
  readonly transferEncoding: string
  /** MIME part path, `1.2`; empty string for a single-part message. */
  readonly part: string
}

/**
 * Every hook core fires, keyed by name: each v3 session, lifecycle and log hook with its v3 meaning (01 §12.3), plus
 * native additions marked NEW. Other packages augment this interface: `@haraka/queue` (the v3 outbound hooks),
 * `@haraka/imap`, `@haraka/deliver`, `@haraka/store` (store events).
 */
export interface HookMap {
  /** v3; legacy stage only. Runs once in each process that hosts plugins. Native plugins use `setup()`. */
  init_master: ObserveSpec<'server', [], true>
  init_child: ObserveSpec<'server', [], true>
  /** v3; legacy only. Gives legacy plugins `server.http`; native plugins use the admin API extension point. */
  init_http: ObserveSpec<'server', [], true>
  init_wss: ObserveSpec<'server', [], true>

  /** Every handler runs; verdicts are ignored (v3). */
  connect_init: ObserveSpec<'session', [], true>
  /** Provides the verified PTR name, or null. */
  lookup_rdns: ProvideSpec<'session', [], string | null, Refuse>
  connect: DecideSpec<'session', [], Verdict>
  /** NEW. SNI certificate selection before the TLS handshake completes. */
  tls_cert: ProvideSpec<'session', [servername: string | null], TlsCredentials>
  /** EHLO keywords, e.g. `['PIPELINING', 'SIZE 26214400']`. */
  capabilities: TransformSpec<'session', readonly string[]>
  /** `reply` = the plugin answered; v3 HOOK_NEXT exists only in the legacy stage. */
  unrecognized_command: DecideSpec<'session', [verb: string, rest: string], Refuse | 'reply'>
  helo: DecideSpec<'session', [host: string], Verdict>
  ehlo: DecideSpec<'session', [host: string], Verdict>
  /** NEW. After a SASL exchange succeeded; may still refuse the identity (policy, bans, tenant state). */
  auth: DecideSpec<'session', [identity: AuthIdentity], Verdict>
  /** The transaction exists before this hook runs (01 §10 C3). */
  mail: DecideSpec<'transaction', [from: Address, params: EsmtpParams], Verdict>
  /** NEW. Alias/forward expansion before `rcpt`: one address in, one or more out. */
  rcpt_rewrite: TransformSpec<'transaction', readonly Address[], [params: EsmtpParams], Refuse>
  /** CONT with no relaying and no accept = 550 "I cannot deliver mail for …" (v3 default kept). */
  rcpt: DecideSpec<'transaction', [rcpt: Recipient], Verdict>
  rcpt_ok: DecideSpec<'transaction', [rcpt: Recipient], Verdict>
  data: DecideSpec<'transaction', [], Verdict>
  /** NEW (v3 `add_body_filter`). Rewrites one decoded MIME part on its way into the stored message. */
  body_filter: TransformSpec<'transaction', Uint8Array, [part: BodyPartInfo]>
  data_post: DecideSpec<'transaction', [], Verdict | 'discard' | 'quarantine'>
  max_data_exceeded: DecideSpec<'transaction', [], 'reject' | 'disconnect'>
  /** First provider takes the message (v3 OK). Nothing provided = 451 "Queuing declined or disabled, try later". */
  queue: ProvideSpec<'transaction', [], QueueReceipt, Refuse | 'discard' | 'quarantine'>
  /** As `queue`, for relaying transactions; default provider is the v4 outbound queue. */
  queue_outbound: ProvideSpec<'transaction', [], QueueReceipt, Refuse | 'discard' | 'quarantine'>
  queue_ok: ObserveSpec<'transaction', [receipt: QueueReceipt]>
  /** The argument native handlers get; the legacy stage passes none (v3 `vrfy` gets no params, 01 §10 C2). */
  vrfy: DecideSpec<'session', [argument: string], Verdict>
  noop: DecideSpec<'session', [], Refuse>
  rset: ObserveSpec<'session', [], true>
  quit: ObserveSpec<'session', [], true>
  reset_transaction: ObserveSpec<'session', [], true>
  disconnect: ObserveSpec<'session', []>
  /** Runs on every reject/tempfail before it is sent. `accept` overrides it and resumes the original chain (v3 OK). */
  deny: DecideSpec<'session', [denied: RecordedDecision], 'accept'>
  /** v3; legacy stage only. Native logging uses LogSink, never a hook chain (00 §3.2.9). */
  log: ObserveSpec<'server', [record: LogRecord]>
}

export type HookName = keyof HookMap & string

type KindOf<N extends HookName> = HookMap[N] extends { kind: infer K } ? K : never
type NamesOfKind<K extends HookKind> = { [N in HookName]: KindOf<N> extends K ? N : never }[HookName]

export type DecideHookName = NamesOfKind<'decide'>
export type ProvideHookName = NamesOfKind<'provide'>
export type TransformHookName = NamesOfKind<'transform'>
export type ObserveHookName = NamesOfKind<'observe'>

export type HookCtx<N extends HookName, C> = HookMap[N] extends { ctx: infer X extends CtxName } ? CtxMap<C>[X] : never
export type HookArgs<N extends HookName> = HookMap[N] extends { args: infer A extends readonly unknown[] } ? A : never
export type HookDecision<N extends HookName> = HookMap[N] extends { decisions: infer D extends Action }
  ? DecisionOf<D>
  : never
export type HookValue<N extends HookName> = HookMap[N] extends { value: infer V } ? V : never

/**
 * The handler type for hook N with plugin config C. Returning `undefined` (or nothing) means continue. Sync returns
 * stay on the kernel's sync fast path; only a returned promise is awaited (00 §1.2).
 */
export type HookHandler<N extends HookName, C = unknown> =
  KindOf<N> extends 'decide'
    ? (ctx: HookCtx<N, C>, ...args: HookArgs<N>) => MaybePromise<HookDecision<N> | undefined | void>
    : KindOf<N> extends 'provide'
      ? (ctx: HookCtx<N, C>, ...args: HookArgs<N>) => MaybePromise<HookValue<N> | HookDecision<N> | undefined | void>
      : KindOf<N> extends 'transform'
        ? (
            ctx: HookCtx<N, C>,
            value: HookValue<N>,
            ...args: HookArgs<N>
          ) => MaybePromise<HookValue<N> | HookDecision<N> | undefined | void>
        : (ctx: HookCtx<N, C>, ...args: HookArgs<N>) => MaybePromise<void>

export type PluginHooks<C> = { readonly [N in HookName]?: HookHandler<N, C> }
