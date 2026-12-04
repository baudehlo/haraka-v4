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

const CR = 0x0d
const LF = 0x0a
const DOT = 0x2e
const CRLF = Buffer.from('\r\n')

interface SendOptions {
  readonly notes?: Record<string, unknown>
  readonly dot_stuffed?: boolean
  readonly remove_msgid?: boolean
  readonly remove_date?: boolean
}

/**
 * A message body a v3 plugin hands to `send_email`: a string, a Buffer, a transaction's message_stream, or a readable
 * stream (a quarantine file). Stream chunks are joined before decoding, so no byte is lost at a chunk boundary.
 */
async function bytesOf(contents: unknown, dotStuffed: boolean): Promise<Buffer> {
  if (typeof contents === 'string') return Buffer.from(contents)
  if (contents instanceof Uint8Array) return Buffer.from(contents)
  const stream = contents as { get_data?(o: object, cb: (b: Buffer) => void): void } & AsyncIterable<
    Uint8Array | string
  >
  if (stream.get_data) {
    const get = stream.get_data.bind(stream)
    return new Promise((resolve) => get({ dot_stuffed: !dotStuffed }, resolve))
  }
  const chunks: (Uint8Array | string)[] = []
  for await (const c of stream) chunks.push(c)
  if (typeof chunks[0] === 'string') return Buffer.from(chunks.join(''))
  return Buffer.concat(chunks as Uint8Array[])
}

/**
 * Lines as the queue holds them (dot-unstuffed, CRLF), like a message received over SMTP. A run of CRs before LF is one
 * line end; any other CR is one too, because a peer that reads a lone CR as a line end would see one there (v3 #3686).
 * Text after such a CR was not at a line start for the caller, so it was never dot-stuffed.
 */
function queueLines(bytes: Buffer, dotStuffed: boolean): Buffer[] {
  const lines: Buffer[] = []
  for (let start = 0; start < bytes.length; ) {
    const lf = bytes.indexOf(LF, start)
    const next = lf < 0 ? bytes.length : lf + 1
    let end = lf < 0 ? bytes.length : lf
    while (end > start && bytes[end - 1] === CR) end--
    let from = dotStuffed && bytes[start] === DOT ? start + 1 : start
    for (let cr = bytes.indexOf(CR, from); cr >= 0 && cr < end; cr = bytes.indexOf(CR, from)) {
      lines.push(bytes.subarray(from, cr))
      from = cr + 1
    }
    lines.push(bytes.subarray(from, end))
    start = next
  }
  return lines
}

/** The header field a line starts, lower-cased; null for a continuation line. */
const fieldName = (line: Buffer): string | null => {
  if (line[0] === 0x20 || line[0] === 0x09) return null
  const colon = line.indexOf(':')
  return colon < 0 ? null : line.subarray(0, colon).toString('latin1').trim().toLowerCase()
}

/** The queued body; `remove_msgid` and `remove_date` drop those fields when resending from a quarantine (v3 #3684). */
async function queueBody(contents: unknown, options: SendOptions): Promise<Buffer> {
  const lines = queueLines(await bytesOf(contents, options.dot_stuffed === true), options.dot_stuffed === true)
  const remove = new Set([...(options.remove_msgid ? ['message-id'] : []), ...(options.remove_date ? ['date'] : [])])
  const out: Buffer[] = []
  let inHeader = remove.size > 0
  let dropping = false
  for (const line of lines) {
    if (inHeader) {
      if (line.length === 0) inHeader = false
      else {
        const name = fieldName(line)
        if (name !== null) dropping = remove.has(name)
        if (dropping) continue
      }
    }
    out.push(line, CRLF)
  }
  return Buffer.concat(out)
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
    const opts = (options ?? {}) as SendOptions
    const body = await queueBody(contents, opts)
    const items = await queue.enqueue(
      {
        traceId: randomBytes(16).toString('hex') as TraceId,
        tenant: null,
        mailFrom: address(from),
        mailParams: {},
        rcpts,
        notes: jsonNotes(opts.notes ?? {}),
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
