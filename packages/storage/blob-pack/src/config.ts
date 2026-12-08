import path from 'node:path'
import type { Infer, Shape } from '@haraka/config/schema'
import type { PackBlobStoreOptions } from './store.ts'

/**
 * The `[pack]` section of `store.ini`, read when `[main] blob = pack`. A relative `dir` resolves against the
 * directory the caller passes (the server's data directory).
 */
export const packConfigShape = {
  dir: 'path=blobs-pack',
  segment_size: 'bytes=64MB',
  spool_size: 'bytes=1MB',
  batch_size: 'bytes=16MB',
  compact_below: { type: 'number', default: 0.5, min: 0, max: 1 },
} as const satisfies Shape

export type PackConfig = Infer<typeof packConfigShape>

export function packOptions(cfg: PackConfig, baseDir: string): PackBlobStoreOptions {
  return {
    dir: path.resolve(baseDir, cfg.dir),
    segmentBytes: cfg.segment_size,
    spoolBytes: cfg.spool_size,
    batchBytes: cfg.batch_size,
    compactBelow: cfg.compact_below,
  }
}
