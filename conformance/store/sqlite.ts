import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMemoryBlobStore } from '@haraka/store'
import { createSqliteDriver, SCHEMA_VERSION } from '@haraka/store-sqlite'
import type { StoreHarness } from './kit.ts'

/** store-sqlite in-process (nodes=0), one temporary directory per instance. */
export const sqliteHarness: StoreHarness = {
  name: 'sqlite',
  durable: true,
  schemaVersion: SCHEMA_VERSION,
  async open(opts = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-t2s-sqlite-'))
    const blobs = createMemoryBlobStore()
    const make = () => createSqliteDriver({ dir, ...(opts.pageSize ? { pageSize: opts.pageSize } : {}) })
    let driver = make()
    return {
      blobs,
      get driver() {
        return driver
      },
      async restart() {
        await driver.close()
        driver = make()
        return { driver, blobs }
      },
      async destroy() {
        await driver.close()
        fs.rmSync(dir, { recursive: true, force: true })
      },
    }
  },
}
