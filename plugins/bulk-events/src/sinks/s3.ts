import type { EventBatch, EventSink } from '@haraka/core'
import type { S3Client } from '@haraka/blob-s3'

export interface S3SinkOptions {
  readonly name: string
  readonly client: S3Client
  /** Key prefix, e.g. `events/`. */
  readonly prefix: string
}

/**
 * Each batch is one NDJSON object, `<prefix><yyyy>/<mm>/<dd>/<first event id>-<count>.ndjson` by the first event's
 * time. The key is made from the batch alone, so a batch sent again after a crash overwrites its own object.
 */
export function s3Sink(o: S3SinkOptions): EventSink {
  return {
    name: o.name,
    async send(batch: EventBatch, signal: AbortSignal) {
      const first = batch.events[0]
      if (!first) return
      const day = first.time.slice(0, 10).replaceAll('-', '/')
      const key = `${o.prefix}${day}/${first.id}-${batch.events.length}.ndjson`
      const res = await o.client.request('PUT', key, {
        body: Buffer.from(batch.ndjson),
        headers: { 'content-type': 'application/x-ndjson' },
        signal,
      })
      await res.body?.cancel()
    },
  }
}
