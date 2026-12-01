import { randomBytes } from 'node:crypto'
import { Address } from '@haraka/email-address'
import type { Address as CoreAddress, TraceId } from '@haraka/core'
import type { outbound } from '@haraka/legacy'
import type { QueueStore } from '@haraka/queue'
import { jsonNotes } from '../queue-default.ts'
import type { DeliveryRules } from '../smtp/session.ts'

const address = (a: unknown): CoreAddress => {
  const text = typeof a === 'string' ? a : String((a as { address?: unknown }).address ?? a)
  return new Address(text.startsWith('<') ? text : `<${text}>`) as unknown as CoreAddress
}

/** A message body a v3 plugin hands to `send_email`: a string, a Buffer, or a transaction's message_stream. */
async function bytesOf(contents: unknown): Promise<Uint8Array> {
  if (typeof contents === 'string') return Buffer.from(contents.replace(/\r?\n/g, '\r\n'))
  if (contents instanceof Uint8Array) return contents
  const stream = contents as { get_data(cb: (b: Buffer) => void): void }
  return new Promise((resolve) => stream.get_data((b) => resolve(b)))
}

/** v3 `outbound.send_email` into the v4 queue: local recipients to the delivery step, the rest to outbound. */
export function queueSender(queue: QueueStore, rules: Pick<DeliveryRules, 'domain'>): outbound.OutboundSender {
  return async ({ from, to, contents, options }) => {
    const signal = AbortSignal.timeout(30_000)
    const rcpts = []
    for (const t of Array.isArray(to) ? to : [to]) {
      const a = address(t)
      const domain = String(a.host).toLowerCase()
      const local = (await rules.domain(domain, signal)) === 'local'
      rcpts.push({
        address: a,
        params: {},
        destination: local
          ? { class: 'local', domain, transport: 'store', relay: null }
          : { class: 'remote', domain, transport: 'smtp', relay: null },
      })
    }
    const body = await bytesOf(contents)
    const items = await queue.enqueue(
      {
        traceId: randomBytes(16).toString('hex') as TraceId,
        tenant: null,
        mailFrom: address(from),
        mailParams: {},
        rcpts,
        notes: jsonNotes(
          ((options as { notes?: Record<string, unknown> } | undefined)?.notes ?? {}) as Record<string, unknown>,
        ),
        origin: { session: null, txn: null, remoteIp: null, auth: null },
        dsn: {},
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(body)
            controller.close()
          },
        }),
      },
      signal,
    )
    return items.map((i) => i.id).join(',')
  }
}
