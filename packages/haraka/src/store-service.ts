import path from 'node:path'
import { createFsBlobStore } from '@haraka/blob-fs'
import { schema } from '@haraka/config'
import { HarakaError } from '@haraka/core'
import { messageIndexer } from '@haraka/message-index'
import {
  createInProcessNotifier,
  createMemoryBlobStore,
  createMemoryDriver,
  createStoreService,
  type MailStoreDriver,
  type StoreEvent,
  storeConfigShape,
  storeServiceRef,
} from '@haraka/store'
import { createSqliteDriver, startStoreProcesses } from '@haraka/store-sqlite'
import type { HarakaService, ServiceContext } from './service.ts'

const storeSchema = schema({
  ...storeConfigShape,
  sqlite: { dir: 'string=store/accounts', fullfsync: 'bool=false' },
  fs: { dir: 'string=store/blobs' },
})

/**
 * The built-in `store` service (08 §3): store.ini picks the mail store (`sqlite`, `memory`) and the blob store (`fs`,
 * `memory`); the notifier is in-process. Relative dirs are under the install root (the working directory in library
 * mode). With `[processes] count > 0` the SQLite driver runs in store processes this process starts, which suits
 * `nodes=0`; with several workers each would start its own (a gap until the supervisor owns store processes).
 */
export async function storeService(ctx: ServiceContext): Promise<HarakaService> {
  const cfg = (await ctx.config.load('store.ini', storeSchema)).current().value
  const base = ctx.root ?? process.cwd()
  const dir = (d: string) => path.resolve(base, d)
  let stop: () => Promise<void> = async () => undefined
  let driver: MailStoreDriver
  switch (cfg.main.driver) {
    case 'memory':
      driver = createMemoryDriver()
      break
    case 'sqlite':
      if (cfg.processes.count === 0) {
        driver = createSqliteDriver({ dir: dir(cfg.sqlite.dir), fullfsync: cfg.sqlite.fullfsync })
        break
      }
      {
        const procs = await startStoreProcesses({
          dir: dir(cfg.sqlite.dir),
          socketDir: dir(cfg.processes.socket_dir ?? path.join(cfg.sqlite.dir, '..', 'sockets')),
          count: cfg.processes.count,
          fullfsync: cfg.sqlite.fullfsync,
        })
        driver = procs.client()
        stop = () => procs.close()
      }
      break
    default:
      throw new HarakaError('CONFIG_INVALID', `store.ini driver ${cfg.main.driver} is not built in`)
  }
  const blobs = cfg.main.blob === 'memory' ? createMemoryBlobStore() : await createFsBlobStore({ dir: dir(cfg.fs.dir) })
  const service = createStoreService({
    driver,
    blobs,
    notifier: createInProcessNotifier(),
    indexer: messageIndexer,
    maxMessageSize: cfg.main.max_message_size,
    onEvent: (e: StoreEvent) => ctx.kernel.observe(e.hook, e.event as never, ...(e.args as [never, never, never])),
  })
  return {
    name: 'store',
    provides: [{ ref: storeServiceRef, impl: service }],
    drain: () => stop(),
    health: () => [{ name: 'store', ok: true, detail: `${cfg.main.driver}+${cfg.main.blob}` }],
  }
}
