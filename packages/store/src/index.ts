import { createExtensionPoint, createServiceRef } from '@haraka/core'
import type { StoreService } from './account-store.ts'
import type { BlobStore } from './blob.ts'
import type { MailStoreDriver } from './driver.ts'
import type { Notifier } from './notifier.ts'
import type { SearchIndex } from './search.ts'

export type * from './model.ts'
export type * from './changes.ts'
export * from './errors.ts'
export type * from './blob.ts'
export type * from './search.ts'
export type * from './notifier.ts'
export type * from './driver.ts'
export type * from './account-store.ts'
export * from './config.ts'
export * from './uidset.ts'
export * from './beacon.ts'
export * from './memory/blob.ts'
export * from './memory/notifier.ts'

type Factory<T> = (options: Readonly<Record<string, unknown>>) => T | Promise<T>

export const storeServiceRef = createServiceRef<StoreService>('store.service')

/** Drivers register by name; `store.ini [main]` picks one of each. */
export const storeDriversExtensionPoint = createExtensionPoint<{
  mailStore(name: string, create: Factory<MailStoreDriver>): void
  blobStore(name: string, create: Factory<BlobStore>): void
  searchIndex(name: string, create: Factory<SearchIndex>): void
  notifier(name: string, create: Factory<Notifier>): void
}>('store.drivers')
