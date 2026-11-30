import path from 'node:path'
import { createFsBlobStore } from '@haraka/blob-fs'
import { createPackBlobStore, packConfigShape, packOptions } from '@haraka/blob-pack'
import { schema } from '@haraka/config'
import { HarakaError } from '@haraka/core'
import { messageIndexer } from '@haraka/message-index'
import { directoryServiceRef } from '@haraka/auth'
import { davConfigShape } from '@haraka/dav'
import { groupwareParser, groupwareServiceRef, indexWindow } from '@haraka/groupware'
import {
  createGroupwareService,
  createInProcessNotifier,
  createMemoryBlobStore,
  createMemoryDriver,
  createMemoryGroupwareDriver,
  createStoreService,
  type GroupwareDriver,
  type MailStoreDriver,
  type SearchIndex,
  type StoreEvent,
  storeConfigShape,
  storeServiceRef,
} from '@haraka/store'
import { createSqliteDriver, startStoreProcesses } from '@haraka/store-sqlite'
import { createFts5SearchIndex, startFts5Process } from '@haraka/search-fts5'
import type { HarakaService, ServiceContext } from './service.ts'

const storeSchema = schema({
  ...storeConfigShape,
  sqlite: { dir: 'string=store/accounts', fullfsync: 'bool=false' },
  fs: { dir: 'string=store/blobs' },
  pack: packConfigShape,
  search: { dir: 'string=store/search' },
})

/**
 * store.ini `[main] search`: `fts5` (default) runs the FTS5 index in its own process (08 §6.2), `fts5-inline` in
 * this process (tests, tiny installs), `none` scans stored indexes on every text search.
 */
function searchIndex(kind: string, dir: string): (SearchIndex & { close(): Promise<void> }) | null {
  switch (kind) {
    case 'fts5':
      return startFts5Process({ dir })
    case 'fts5-inline':
      return createFts5SearchIndex({ dir })
    case 'none':
      return null
    default:
      throw new HarakaError('CONFIG_INVALID', `store.ini search ${kind} is not built in`)
  }
}

/** `dav.ini` limits and default collection names for the groupware store, read once at start. */
async function groupwareSettings(ctx: ServiceContext) {
  const dav = (await ctx.config.load('dav.ini', schema(davConfigShape))).current().value
  return {
    limits: {
      maxResourceSize: dav.limits.max_resource_size,
      maxCollections: dav.limits.max_collections,
      maxObjectsPerCollection: dav.limits.max_objects_per_collection,
    },
    defaults: {
      calendarName: dav.calendar.default_name,
      addressBookName: dav.addressbook.default_name,
      timeZone: dav.calendar.default_timezone === '' ? null : dav.calendar.default_timezone,
    },
  }
}

/**
 * The built-in `store` service (08 §3): store.ini picks the mail store (`sqlite`, `memory`) and the blob store (`fs`,
 * `memory`); the notifier is in-process. It also provides the groupware store (calendars and contacts) on the same
driver, with a notifier of its own. Relative dirs are under the install root (the working directory in library
 * mode). With `[processes] count > 0` the SQLite driver runs in store processes this process starts, which suits
 * `nodes=0`; with several workers each would start its own (a gap until the supervisor owns store processes).
 */
export async function storeService(ctx: ServiceContext): Promise<HarakaService> {
  const cfg = (await ctx.config.load('store.ini', storeSchema)).current().value
  const base = ctx.root ?? process.cwd()
  const dir = (d: string) => path.resolve(base, d)
  let stop: () => Promise<void> = async () => undefined
  let driver: MailStoreDriver
  let groupwareDriver: GroupwareDriver
  // store-sqlite runs the pack's segment fsyncs in its own commit rounds, so blob and WAL flushes never overlap
  let syncFile: ((file: string) => Promise<void>) | undefined
  switch (cfg.main.driver) {
    case 'memory':
      driver = createMemoryDriver()
      groupwareDriver = createMemoryGroupwareDriver()
      break
    case 'sqlite':
      if (cfg.processes.count === 0) {
        {
          const sqlite = createSqliteDriver({ dir: dir(cfg.sqlite.dir), fullfsync: cfg.sqlite.fullfsync })
          driver = sqlite
          groupwareDriver = sqlite.groupware
          syncFile = (file) => sqlite.syncFile(file)
          stop = () => sqlite.close()
        }
        break
      }
      {
        const procs = await startStoreProcesses({
          dir: dir(cfg.sqlite.dir),
          socketDir: dir(cfg.processes.socket_dir ?? path.join(cfg.sqlite.dir, '..', 'sockets')),
          count: cfg.processes.count,
          fullfsync: cfg.sqlite.fullfsync,
        })
        const client = procs.client()
        driver = client
        groupwareDriver = client.groupware
        syncFile = (file) => client.syncFile(file)
        stop = async () => {
          await client.close()
          await procs.close()
        }
      }
      break
    default:
      throw new HarakaError('CONFIG_INVALID', `store.ini driver ${cfg.main.driver} is not built in`)
  }
  const blobs =
    cfg.main.blob === 'memory'
      ? createMemoryBlobStore()
      : cfg.main.blob === 'pack'
        ? await createPackBlobStore({ ...packOptions(cfg.pack, base), ...(syncFile ? { sync: syncFile } : {}) })
        : await createFsBlobStore({ dir: dir(cfg.fs.dir) })
  const search = searchIndex(cfg.main.search, dir(cfg.search.dir))
  const service = createStoreService({
    driver,
    blobs,
    notifier: createInProcessNotifier(),
    indexer: messageIndexer,
    maxMessageSize: cfg.main.max_message_size,
    ...(search === null ? {} : { search }),
    onEvent: (e: StoreEvent) => ctx.kernel.observe(e.hook, e.event as never, ...(e.args as [never, never, never])),
  })
  const groupware = createGroupwareService({
    driver: groupwareDriver,
    notifier: createInProcessNotifier(),
    ensureAccount: (account, signal) => service.ensureAccount(account, signal),
    // `haraka store verify` re-derives each index the way DAV and JMAP wrote it
    parse: (kind, bytes, name, window) =>
      kind === 'calendar'
        ? groupwareParser.parseObject('calendar', bytes, name, { window: window ?? indexWindow(Date.now()) })
        : groupwareParser.parseObject('addressbook', bytes, name, { window: indexWindow(Date.now()) }),
    // D28: the directory's STORAGE limit less what mail uses; the directory may be composed after the store
    storageQuota: async (account, signal) => {
      const owner = await ctx.services.find(directoryServiceRef)?.principalByAccount?.(account, signal)
      const limit = owner?.quota?.storage ?? null
      if (limit === null) return null
      const mail = await service.open(account, signal)
      try {
        const roots = await mail.quota(signal)
        return Math.max(0, limit - (roots[0]?.resources.get('STORAGE')?.usage ?? 0))
      } finally {
        await mail.close()
      }
    },
    ...(await groupwareSettings(ctx)),
  })
  return {
    name: 'store',
    provides: [
      { ref: storeServiceRef, impl: service },
      { ref: groupwareServiceRef, impl: groupware },
    ],
    async drain() {
      await stop()
      await search?.close()
      await (blobs as { close?: () => Promise<void> }).close?.()
    },
    health: () => [{ name: 'store', ok: true, detail: `${cfg.main.driver}+${cfg.main.blob}` }],
  }
}
