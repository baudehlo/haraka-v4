import type {
  BaseCtx,
  Cancellable,
  DecideSpec,
  Logger,
  ObserveSpec,
  ProvideSpec,
  Reply,
  TransformSpec,
  Transaction,
} from '@haraka/core'
import type { Destination, QueueItem, QueueRecipient } from './item.ts'
import type { TlsAttempt, TlsPolicy } from './tls-policy.ts'

/** v3 HarakaMx (get_mx OK may return a host string, object or array: the legacy stage normalises to this). */
export interface MxHost {
  readonly exchange: string
  readonly priority: number
  readonly port: number
  /** Deliver with LMTP instead of SMTP. */
  readonly lmtp: boolean
  readonly auth?: { readonly user: string; readonly pass: string; readonly mechanism?: string }
  readonly bindIp?: string
  readonly fromDns: boolean
}

export interface DeliveryAttempt {
  readonly item: QueueItem
  readonly attempt: number
  readonly startedAt: number
}

/** The positional v3 `delivered` params as a record: `[host, ip, response, delay, port, mode, ok_recips, secured, authenticated]`. */
export interface DeliveryReport {
  readonly host: string
  readonly ip: string
  readonly response: Reply
  readonly delayMs: number
  readonly port: number
  readonly mode: 'SMTP' | 'LMTP' | (string & {})
  readonly delivered: readonly QueueRecipient[]
  readonly secured: boolean
  readonly authenticated: boolean
  readonly tls: TlsAttempt | null
}

export interface DeferInfo {
  readonly delayMs: number
  readonly error: string
  readonly rcpts: readonly QueueRecipient[]
}

export interface DeliveryCtx<C> extends BaseCtx<C> {
  readonly delivery: DeliveryAttempt
  /** Bound to queue_id and the original txn_id + trace_id (00 §3.2.14.4). */
  readonly log: Logger
}

export type RecipientOutcome = {
  readonly rcpt: QueueRecipient
  readonly outcome: 'delivered' | 'deferred' | 'bounced'
  readonly reply: Reply
}

/** Delivers one leased item to one destination. SMTP is the default transport; LMTP, the store and ESP APIs are others. */
export interface OutboundTransport {
  readonly name: string
  deliver(
    item: QueueItem,
    mx: readonly MxHost[],
    tls: TlsPolicy | null,
    body: ReadableStream<Uint8Array>,
    log: Logger,
    signal?: Cancellable,
  ): Promise<{
    readonly results: readonly RecipientOutcome[]
    readonly report: DeliveryReport | null
  }>
}

export interface OutboundOptions {
  readonly maxConnectionsPerDestination: number
  readonly maxConnections: number
  /** RSET reuse: messages per connection, idle time before close. */
  readonly reuse: { readonly maxMessages: number; readonly idleMs: number }
  readonly pipelining: boolean
  /** Retry schedule in seconds; past its end the message bounces. */
  readonly retrySchedule: readonly number[]
  /** Delivery-time crashes before the item is quarantined instead of retried (00 §4.5). */
  readonly quarantineAfterCrashes: number
}

declare module '@haraka/core' {
  interface CtxMap<C> {
    delivery: DeliveryCtx<C>
  }
  interface TargetMap {
    delivery: DeliveryAttempt
  }
  interface HookMap {
    /** v3: runs on the transaction before `outbound.send_trans_email` splits it. */
    pre_send_trans_email: ObserveSpec<'transaction', [txn: Transaction], true>
    /** v3: `tempfail` with `retryAfter` = v3 DELAY; `accept` = the plugin took the message. */
    send_email: DecideSpec<'delivery', [], 'accept' | 'tempfail'>
    /** NEW: per-recipient routing before MX lookup (smarthost, LMTP, local class). */
    route: TransformSpec<'delivery', Destination>
    get_mx: ProvideSpec<'delivery', [domain: string], readonly MxHost[], 'tempfail' | 'reject'>
    /** NEW: computes the per-message TLS policy for this attempt. */
    tls_policy: TransformSpec<'delivery', TlsPolicy>
    /**
     * v3 deleted the mail on anything but CONT/DENYSOFT (01 §10 C2). Native: `discard` must be explicit; any other
     * return keeps the deferral.
     */
    deferred: DecideSpec<'delivery', [info: DeferInfo], 'discard'>
    bounce: ObserveSpec<'delivery', [error: Reply, rcpts: readonly QueueRecipient[]]>
    delivered: ObserveSpec<'delivery', [report: DeliveryReport]>
  }
}
