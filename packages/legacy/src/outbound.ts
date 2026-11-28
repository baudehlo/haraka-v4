import { logger } from './logger.ts'

/** What `outbound.send_email` was asked to deliver; v4 hands these to its queue, the test kit keeps them. */
export const queued: { from: unknown; to: unknown; contents: unknown; options: unknown }[] = []

const log = logger.log_if_level('INFO', 'LOGINFO', 'outbound')

export function send_email(
  from: unknown,
  to: unknown,
  contents: unknown,
  next?: (code: number, msg: string) => void,
  options?: unknown,
) {
  queued.push({ from, to, contents, options })
  log(`queued message from ${from}`)
  next?.(906, 'queued')
}

export function send_trans_email(
  transaction: { mail_from: unknown; rcpt_to: unknown; message_stream: unknown },
  next?: (code: number, msg: string) => void,
) {
  send_email(transaction.mail_from, transaction.rcpt_to, transaction.message_stream, next)
}
