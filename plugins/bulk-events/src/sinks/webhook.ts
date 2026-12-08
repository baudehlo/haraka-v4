import { createHmac } from 'node:crypto'
import type net from 'node:net'
import { type EventBatch, type EventSink, HarakaError } from '@haraka/core'
import { publicFetch } from '@haraka/core/public-net'

export interface WebhookSinkOptions {
  readonly name: string
  readonly url: string
  /** The HMAC-SHA256 key of the `X-Haraka-Signature` header; null sends none. */
  readonly secret: string | null
  readonly timeoutMs: number
  /** Addresses reachable although not public (a collector on the LAN). */
  readonly allow?: net.BlockList
  /** Seam for tests; the default is `publicFetch`, the SSRF guard. */
  readonly fetch?: typeof publicFetch
  readonly now?: () => number
}

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`; the time in the signed text lets a receiver refuse replays. */
export function webhookSignature(secret: string, unixSeconds: number, body: string): string {
  const mac = createHmac('sha256', secret).update(`${unixSeconds}.${body}`).digest('hex')
  return `t=${unixSeconds},v1=${mac}`
}

/**
 * POSTs each batch as NDJSON; any 2xx acknowledges it. The request goes through `publicFetch`, so the URL reaches only
 * public addresses (or `allow`), checked on the address connected to, and a redirect is a failure.
 */
export function webhookSink(o: WebhookSinkOptions): EventSink {
  const fetchImpl = o.fetch ?? publicFetch
  const now = o.now ?? Date.now
  return {
    name: o.name,
    async send(batch: EventBatch, signal: AbortSignal) {
      const headers: Record<string, string> = {
        'content-type': 'application/x-ndjson',
        'x-haraka-event-count': String(batch.events.length),
      }
      if (o.secret) headers['x-haraka-signature'] = webhookSignature(o.secret, Math.floor(now() / 1000), batch.ndjson)
      const res = await fetchImpl(
        o.url,
        {
          method: 'POST',
          headers,
          body: batch.ndjson,
          signal: AbortSignal.any([signal, AbortSignal.timeout(o.timeoutMs)]),
        },
        o.allow ? { allow: o.allow } : {},
      )
      await res.body?.cancel()
      if (res.status < 200 || res.status > 299)
        throw new HarakaError('SINK_REFUSED', `webhook ${o.name} answered ${res.status}`)
    },
  }
}
