import type { ChangeLogEntry } from './changes.ts'
import type { DecidedBy, EnhancedStatus } from './decision.ts'
import type { OnError } from './error-policy.ts'
import type { QueueId, SessionId, TraceId, TransactionId } from './ids.ts'
import type { Findings } from './plugin.ts'

/**
 * Out-of-process plugins (00 §9.4, decided 4C). One message schema: the MTA Hooks JSON shapes
 * (draft-degennaro-mta-hooks-02) with Haraka additions under the `haraka` key. Two transports: HTTP for remote
 * services, NDJSON over a unix socket for local child processes. The field names below follow the draft as read for
 * WP0 and must be re-checked against its text when the client is built.
 */
export type MtaHooksStage = 'connect' | 'ehlo' | 'mail' | 'rcpt' | 'data' | 'auth'

export interface MtaHooksAddress {
  readonly address: string
  readonly parameters?: Readonly<Record<string, string | null>>
}

export interface MtaHooksRequest {
  readonly context: {
    readonly stage: MtaHooksStage
    readonly client: { readonly ip: string; readonly port: number; readonly ptr?: string; readonly ehlo?: string; readonly activeConnections?: number }
    readonly sasl?: { readonly login: string; readonly method: string }
    readonly tls?: { readonly version: string; readonly cipher: string; readonly cipherBits?: number; readonly certIssuer?: string; readonly certSubject?: string }
    readonly server: { readonly name?: string; readonly port: number; readonly ip?: string }
    readonly queue?: { readonly id: string }
    readonly protocol: { readonly version: number }
  }
  readonly envelope?: { readonly from: MtaHooksAddress; readonly to: readonly MtaHooksAddress[] }
  readonly message?: {
    readonly headers: readonly (readonly [name: string, value: string])[]
    readonly serverHeaders?: readonly (readonly [name: string, value: string])[]
    /** Present only when the plugin subscribed to the body. */
    readonly contents?: string
    readonly size: number
  }
  readonly haraka: HarakaRequestExtension
}

/** Haraka's namespace, offered back to the draft. */
export interface HarakaRequestExtension {
  readonly version: 1
  readonly ids: { readonly conn_id: SessionId; readonly txn_id?: TransactionId; readonly queue_id?: QueueId; readonly trace_id: TraceId }
  readonly deadlineMs: number
  readonly findings?: Readonly<Record<string, Findings>>
  readonly changes?: readonly ChangeLogEntry[]
}

export type MtaHooksModification =
  | { readonly type: 'changeFrom'; readonly value: string; readonly parameters?: Readonly<Record<string, string | null>> }
  | { readonly type: 'addRecipient'; readonly value: string; readonly parameters?: Readonly<Record<string, string | null>> }
  | { readonly type: 'deleteRecipient'; readonly value: string }
  | { readonly type: 'replaceContents'; readonly value: string }
  | { readonly type: 'addHeader'; readonly name: string; readonly value: string }
  | { readonly type: 'insertHeader'; readonly index: number; readonly name: string; readonly value: string }
  | { readonly type: 'changeHeader'; readonly index: number; readonly name: string; readonly value: string }
  | { readonly type: 'deleteHeader'; readonly index: number; readonly name: string }

export interface MtaHooksResponse {
  readonly action: 'accept' | 'discard' | 'reject' | 'quarantine'
  readonly response?: { readonly status?: number; readonly enhancedStatus?: EnhancedStatus; readonly message?: string; readonly disconnect?: boolean }
  readonly modifications?: readonly MtaHooksModification[]
  readonly haraka?: { readonly findings?: Findings; readonly log?: readonly { readonly level: string; readonly msg: string }[] }
}

export type ExternalTransport =
  | { readonly type: 'http'; readonly url: string; readonly headers?: Readonly<Record<string, string>> }
  | { readonly type: 'unix'; readonly path: string }
  /** Core starts the process with Node `--permission` flags and speaks NDJSON over a unix socket it creates. */
  | { readonly type: 'spawn'; readonly command: readonly string[]; readonly allow?: { readonly net?: readonly string[]; readonly fsRead?: readonly string[]; readonly fsWrite?: readonly string[] }; readonly restart: 'never' | 'on-failure' | 'always' }

/** `[mtahooks.<name>]` in external.ini. */
export interface ExternalPluginSpec {
  readonly name: string
  readonly transport: ExternalTransport
  readonly stages: readonly MtaHooksStage[]
  /** Only these stages carry the body (milter SMFIP_NOBODY idea). */
  readonly bodyStages?: readonly MtaHooksStage[]
  /** Modifications it may make. Default empty: findings and stricter-only decisions. */
  readonly grants?: readonly MtaHooksModification['type'][]
  /** Default true: may reject or tempfail, may not accept what the policy rejected (draft §5.7). */
  readonly stricterOnly?: boolean
  readonly timeout_ms: number
  readonly on_error: OnError
}

/** `[milter.<name>]`: Haraka is the MTA side of the milter protocol (v6). */
export interface MilterSpec {
  readonly name: string
  /** `inet:host:port` or `unix:/path`, the Postfix/Sendmail notation. */
  readonly socket: string
  readonly stages: readonly MtaHooksStage[]
  readonly timeout_ms: number
  readonly on_error: OnError
}

/** `[policy.<name>]`: Postfix policy delegation protocol client (attribute=value lines). */
export interface PolicyDelegationSpec {
  readonly name: string
  readonly socket: string
  readonly stage: 'rcpt' | 'data' | 'mail'
  readonly timeout_ms: number
  readonly on_error: OnError
}

/** What an external decision becomes in decidedBy. */
export type ExternalDecidedBy = DecidedBy & { readonly external: { readonly kind: 'mtahooks' | 'milter' | 'policy'; readonly name: string } }
