import type { JsonValue, TraceId } from '@haraka/core'
import type { Destination, EnqueueRequest, QueueStore } from '@haraka/queue'
import type { QueueReceipt } from '@haraka/smtp'
import type { DeliveryRules } from './smtp/session.ts'
import type { SmtpSession, SmtpTransaction } from './smtp/state.ts'

/** Transaction notes as JSON (01 §10 C3): what does not survive JSON (functions, sockets, cycles) is dropped. */
export function jsonNotes(notes: Record<string, unknown>): Record<string, JsonValue> {
  const seen = new WeakSet<object>()
  const text = JSON.stringify(notes, (_k, v: unknown) => {
    if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return undefined
    if (typeof v === 'object' && v !== null) {
      if (seen.has(v)) return undefined
      seen.add(v)
    }
    return v
  })
  return text === undefined ? {} : (JSON.parse(text) as Record<string, JsonValue>)
}

const param = (v: string | true | undefined) => (typeof v === 'string' ? v : undefined)

/**
 * The core `queue`/`queue_outbound` default (00 §3.2.7, 07 §4.1): recipients in our local domains go to the `local`
 * class (the delivery step), the rest to `remote` per recipient domain. Resolves once the queue store made it durable.
 */
export function defaultEnqueue(queue: QueueStore, rules: Pick<DeliveryRules, 'domain'>) {
  return async (session: SmtpSession, txn: SmtpTransaction, signal: AbortSignal): Promise<QueueReceipt> => {
    const rcpts: EnqueueRequest['rcpts'][number][] = []
    for (const rcpt of txn.rcpts) {
      if (rcpt.status !== 'accepted') continue
      const domain = (rcpt.address.host ?? '').toLowerCase()
      const local = (await rules.domain(domain, signal)) === 'local'
      const destination: Destination = local
        ? { class: 'local', domain, transport: 'store', relay: null }
        : { class: 'remote', domain, transport: 'smtp', relay: null }
      rcpts.push({ address: rcpt.address, params: rcpt.params, destination })
    }
    const ret = param(txn.mailParams.RET)
    const envid = param(txn.mailParams.ENVID)
    const priority = param(txn.mailParams['MT-PRIORITY'])
    const body = txn.body
    if (body === null || txn.mailFrom === null) throw new Error('enqueue before end of data')
    const items = await queue.enqueue(
      {
        traceId: txn.traceId as TraceId,
        tenant: txn.tenant,
        mailFrom: txn.mailFrom,
        mailParams: txn.mailParams,
        rcpts,
        notes: jsonNotes(txn.notes.legacy),
        origin: { session: session.id, txn: txn.id, remoteIp: session.remote.ip, auth: session.auth },
        dsn: {
          ...(ret === 'FULL' || ret === 'HDRS' ? { ret } : {}),
          ...(envid === undefined ? {} : { envid }),
        },
        ...(priority === undefined ? {} : { priority: Number(priority) }),
        body: body.stream(),
      },
      signal,
    )
    return { id: items[0]?.id ?? txn.id, text: `Message Queued (${txn.id})` }
  }
}
