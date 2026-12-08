import fsp from 'node:fs/promises'
import path from 'node:path'
import type { EventBatch, EventSink } from '@haraka/core'

export interface FileSinkOptions {
  readonly name: string
  readonly path: string
  /** The file is renamed to `<path>.<epoch ms>` and a new one started once it would pass this size; 0 never. */
  readonly rotateBytes: number
  readonly now?: () => number
}

/** Appends each batch to an NDJSON file and fsyncs it before acknowledging (for Vector, Fluent Bit, `tail -F`). */
export function fileSink(o: FileSinkOptions): EventSink {
  const now = o.now ?? Date.now
  let fh: fsp.FileHandle | null = null
  let size = 0
  const open = async () => {
    await fsp.mkdir(path.dirname(o.path), { recursive: true })
    fh = await fsp.open(o.path, 'a')
    size = (await fh.stat()).size
    return fh
  }
  return {
    name: o.name,
    async send(batch: EventBatch) {
      const bytes = Buffer.from(batch.ndjson)
      let file = fh ?? (await open())
      if (o.rotateBytes > 0 && size > 0 && size + bytes.length > o.rotateBytes) {
        await file.close()
        fh = null
        await fsp.rename(o.path, `${o.path}.${now()}`)
        file = await open()
      }
      await file.appendFile(bytes)
      await file.sync()
      size += bytes.length
    },
    async close() {
      await fh?.close()
      fh = null
    },
  }
}
