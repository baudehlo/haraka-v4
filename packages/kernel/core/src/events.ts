import type { EnhancedStatus } from './decision.ts'

/**
 * What happened to one recipient of a queued message; `dsn`: a delivery status notification was queued for the sender;
 * `fbl`: a mailbox provider's feedback-loop report (RFC 5965) says the recipient complained.
 */
export type DeliveryEventType = 'queued' | 'delivered' | 'deferred' | 'bounced' | 'expired' | 'dsn' | 'fbl'

/**
 * One delivery event as exported (version 1; `@haraka/bulk-events` README documents each field). Fields are only ever
 * added within a version; a renamed or removed field bumps `v`.
 */
export interface DeliveryEvent {
  readonly v: 1
  /** The same for every copy of one event, so a consumer drops repeats (export is at least once). */
  readonly id: string
  /** ISO 8601, UTC, milliseconds. */
  readonly time: string
  readonly type: DeliveryEventType
  readonly queueId: string
  /** The message's `Message-ID` field, unfolded; null without one. */
  readonly messageId: string | null
  readonly traceId: string
  readonly tenant: string | null
  /** The envelope sender; empty for the null sender (`<>`). */
  readonly sender: string
  readonly recipient: string
  /** The attempt this event ended, from 1; 0 for `queued`. */
  readonly attempt: number
  readonly destination: {
    readonly domain: string
    /** The queue's traffic class: `remote`, `dsn`, `report`, an operator's class. */
    readonly class: string
    /** The host that answered, and its address; null when no host was reached. */
    readonly mx: string | null
    readonly ip: string | null
    /** The MX site traffic shaping grouped the domain into; null without shaping. */
    readonly site: string | null
  }
  /** The egress source (outbound.ini `[source:<name>]`) the attempt used; null without shaping. */
  readonly source: string | null
  readonly lane: string | null
  /** The sending campaign (bulk injection); null without one, and for `fbl` (a report does not say). */
  readonly campaign: string | null
  /**
   * The egress pool: the one an attempt sent from (traffic shaping), else the pool the item is bound to; null without
   * either, and for `fbl`.
   */
  readonly pool: string | null
  /** The reply that decided the outcome; null for `queued` and `dsn`. */
  readonly reply: { readonly code: number; readonly enhanced: EnhancedStatus | null; readonly text: string } | null
  /** `deferred`: when the next attempt is due (ISO 8601). */
  readonly nextAttempt?: string
  /** `dsn`: the notification's action and its own queue id. */
  readonly dsn?: { readonly action: 'failed' | 'delayed' | 'delivered' | 'relayed'; readonly queueId: string }
  /** `fbl`: the report's fields. */
  readonly fbl?: {
    readonly feedbackType: string
    readonly userAgent: string | null
    readonly arrivalDate: string | null
    readonly reportingMta: string | null
    readonly sourceIp: string | null
  }
}

/** A batch handed to a sink: the events, and the same events as NDJSON (one JSON object per line, each line ending in LF). */
export interface EventBatch {
  readonly events: readonly DeliveryEvent[]
  readonly ndjson: string
}

/**
 * A destination for exported delivery events (a webhook, S3, a file, a third-party Kafka or ClickHouse sink). The
 * exporter sends one batch at a time per sink and marks it sent only when `send` resolves, so `send` must resolve only
 * once the receiver holds the whole batch durably. A rejection retries the same batch later; a sink may therefore see a
 * batch again and should be idempotent per event `id`.
 */
export interface EventSink {
  readonly name: string
  send(batch: EventBatch, signal: AbortSignal): Promise<void>
  close?(): Promise<void>
}
