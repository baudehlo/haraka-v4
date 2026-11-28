import { createHash } from 'node:crypto'
import type { BlobId, Cancellable } from '@haraka/core'
import type { BlobStore, BlobWriter } from '../blob.ts'
import { StoreError } from '../errors.ts'

const PAGE = 500

export function bytesStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      if (bytes.length) controller.enqueue(bytes)
      controller.close()
    },
  })
}

/** Content-addressed blobs in RAM, for tests and the in-memory store. */
export function createMemoryBlobStore(): BlobStore & { readonly bytes: ReadonlyMap<BlobId, Uint8Array> } {
  const bytes = new Map<BlobId, Uint8Array>()
  const written = new Map<BlobId, number>()
  const missing = (id: BlobId) => new StoreError('BLOB_NOT_FOUND', `blob ${id} not found`)
  return {
    name: 'memory',
    bytes,
    writer(): BlobWriter {
      const hash = createHash('sha256')
      const chunks: Uint8Array[] = []
      let state: 'open' | 'done' = 'open'
      const open = () => {
        if (state !== 'open') throw new StoreError('BLOB_IO', 'blob writer already finished')
      }
      return {
        async write(chunk) {
          open()
          hash.update(chunk)
          chunks.push(chunk.slice())
        },
        async commit(signal?: Cancellable) {
          open()
          signal?.throwIfAborted()
          state = 'done'
          const id = hash.digest('hex') as BlobId
          const created = !bytes.has(id)
          if (created) bytes.set(id, Buffer.concat(chunks))
          written.set(id, Date.now())
          return { id, size: (bytes.get(id) as Uint8Array).length, created }
        },
        async abort() {
          state = 'done'
        },
      }
    },
    async get(id, range, signal) {
      signal?.throwIfAborted()
      const b = bytes.get(id)
      if (!b) throw missing(id)
      return bytesStream(range ? b.subarray(range.start, range.end) : b)
    },
    async has(id) {
      return bytes.has(id)
    },
    async size(id) {
      return bytes.get(id)?.length ?? null
    },
    async delete(id) {
      bytes.delete(id)
      written.delete(id)
    },
    async *list(signal) {
      const ids = [...bytes.keys()].sort()
      for (let i = 0; i < ids.length; i += PAGE) {
        signal?.throwIfAborted()
        yield ids.slice(i, i + PAGE)
      }
    },
    async sweep(referenced, { graceMs }, signal) {
      signal?.throwIfAborted()
      const cutoff = Date.now() - graceMs
      let removed = 0
      let size = 0
      for (const [id, b] of bytes) {
        if (referenced(id) || (written.get(id) as number) >= cutoff) continue
        bytes.delete(id)
        written.delete(id)
        removed++
        size += b.length
      }
      return { removed, bytes: size }
    },
    async close() {},
  }
}
