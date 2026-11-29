import type { DsnFields, EnhancedStatus, Reject, Reply, ReplyText, Tempfail } from '@haraka/core'
import type { RecipientOutcome } from './index.ts'

export const reply = (code: number, enhanced: EnhancedStatus, text: ReplyText): Reply => ({
  code,
  enhanced,
  lines: typeof text === 'string' ? [text] : text,
})

export const failedDsn = (r: Reply): DsnFields => ({
  action: 'failed',
  status: r.enhanced ?? '5.0.0',
  diagnostic: { type: 'smtp', code: r.code, text: r.lines.join(' ') },
})

export const rejected = (code: number, enhanced: EnhancedStatus, text: ReplyText): RecipientOutcome => {
  const r = reply(code, enhanced, text)
  return { outcome: 'rejected', reply: r, dsn: failedDsn(r) }
}

export const deferred = (code: number, enhanced: EnhancedStatus, text: ReplyText): RecipientOutcome => ({
  outcome: 'deferred',
  reply: reply(code, enhanced, text),
})

export const fromRefusal = (d: Reject | Tempfail): RecipientOutcome =>
  d.action === 'reject'
    ? {
        outcome: 'rejected',
        reply: reply(d.code, d.enhanced, d.text),
        dsn: d.dsn ?? failedDsn(reply(d.code, d.enhanced, d.text)),
      }
    : deferred(d.code, d.enhanced, d.text)

export const UNKNOWN_USER = (address: string) => rejected(550, '5.1.1', `<${address}>: no such user here`)
