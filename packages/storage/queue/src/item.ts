import type {
  Address,
  BounceCategory,
  DsnFields,
  EsmtpParams,
  JsonValue,
  QueueId,
  Reply,
  SessionId,
  TenantId,
  TraceId,
  TransactionId,
  AuthIdentity,
} from '@haraka/core'
import type { TlsAttempt, TlsPolicy } from './tls-policy.ts'

/**
 * Ready queues are kept per (class, destination) (06 M13). `local` is delivery to the mail store (07 §4.1);
 * `dsn` and `report` keep bounces and DMARC/TLS-RPT reports from competing with user mail. Operators may add classes.
 */
export type TrafficClass = 'remote' | 'local' | 'dsn' | 'report' | (string & {})

export interface Destination {
  readonly class: TrafficClass
  /** Recipient domain for `remote`; account shard or store name for `local`. */
  readonly domain: string
  /** Outbound transport name (`smtp`, `lmtp`, `store`, an ESP plugin). */
  readonly transport: string
  /** Smarthost or LMTP target from routing; null = MX lookup. */
  readonly relay: { readonly host: string; readonly port: number } | null
  /**
   * The recipients' lane: its owner's `get_mx` resolves the hop on every attempt, and nothing else does (`outbound`:
   * routed as without a lane). Only the lane and its key are stored, never the hop, so a config change reaches queued
   * mail.
   */
  readonly lane?: string
  /** The lane owner's token (`Accept.key`), never a host or a credential: queue items are readable by the admin API. */
  readonly laneKey?: string
}

export type QueueRecipientStatus = 'pending' | 'delivered' | 'deferred' | 'bounced'

export interface QueueRecipient {
  readonly address: Address
  readonly params: EsmtpParams
  readonly status: QueueRecipientStatus
  readonly attempts: number
  readonly lastReply?: Reply
  /** Why the last attempt failed for this recipient, read from `lastReply` (`@haraka/outbound` bounce rule packs). */
  readonly category?: BounceCategory
  readonly dsn?: DsnFields
}

/** One queued message for one destination: v3's hmail/todo, with tenant and trace_id from day one (06 M14). */
export interface QueueItem {
  readonly id: QueueId
  readonly traceId: TraceId
  readonly tenant: TenantId | null
  readonly destination: Destination
  readonly mailFrom: Address
  readonly mailParams: EsmtpParams
  readonly rcpts: readonly QueueRecipient[]
  /** Transaction notes as JSON; after a restart it is plain data (01 §10 C3). */
  readonly notes: Readonly<Record<string, JsonValue>>
  readonly origin: {
    readonly session: SessionId | null
    readonly txn: TransactionId | null
    readonly remoteIp: string | null
    readonly auth: AuthIdentity | null
  }
  readonly size: number
  readonly queuedAt: number
  readonly nextAttemptAt: number
  readonly attempts: number
  /** Set from a v3 queue file's `force_tls`: delivery needs at least `required`. */
  readonly tlsPolicy: TlsPolicy | null
  readonly tlsAttempts: readonly TlsAttempt[]
  /** RFC 3461 envelope DSN parameters. */
  readonly dsn: { readonly ret?: 'FULL' | 'HDRS'; readonly envid?: string }
  /** Higher first within a ready queue (RFC 6710 MT-PRIORITY maps here). */
  readonly priority: number
  /** EnqueueRequest.holdUntil, kept so a client can tell a held send from one under way. */
  readonly holdUntil?: number
  /** Set by the quarantine path after N delivery-time crashes (00 §4.5). */
  readonly quarantined?: { readonly reason: string; readonly at: number }
}

/** What `queue_outbound` hands the queue. The queue assigns ids and splits per destination. */
export interface EnqueueRequest {
  readonly traceId: TraceId
  readonly tenant: TenantId | null
  readonly mailFrom: Address
  readonly mailParams: EsmtpParams
  readonly rcpts: readonly {
    readonly address: Address
    readonly params: EsmtpParams
    readonly destination: Destination
  }[]
  readonly notes: Readonly<Record<string, JsonValue>>
  readonly origin: QueueItem['origin']
  readonly dsn: QueueItem['dsn']
  readonly priority?: number
  /**
   * Epoch ms before which the item is not leased (JMAP delayed send, Undo Send); `remove(id)` before then cancels the
   * send. Absent: ready at once.
   */
  readonly holdUntil?: number
  readonly body: ReadableStream<Uint8Array>
}
