import type { DecidedBy, Reply } from './decision.ts'
import type { PluginName, SessionId, TransactionId } from './ids.ts'

/**
 * `node:diagnostics_channel` names and their message types (00 §3.2.9). Metrics and OTel subscribe; nothing is built
 * when nobody subscribes. Other packages export their own channel maps, composed like hook maps.
 */
export interface DiagnosticChannels {
  'haraka:session:start': { readonly session: SessionId }
  'haraka:session:end': { readonly session: SessionId; readonly durationMs: number }
  'haraka:transaction:start': { readonly session: SessionId; readonly txn: TransactionId }
  'haraka:transaction:end': {
    readonly txn: TransactionId
    readonly outcome: 'queued' | 'rejected' | 'tempfailed' | 'reset' | 'aborted'
  }
  'haraka:hook': {
    readonly hook: string
    readonly plugin: PluginName
    readonly durationMs: number
    readonly async: boolean
  }
  'haraka:decision': { readonly decidedBy: DecidedBy; readonly reply?: Reply }
  'haraka:plugin:error': { readonly hook: string; readonly plugin: PluginName; readonly error: unknown }
}

export type DiagnosticChannelName = keyof DiagnosticChannels & string
