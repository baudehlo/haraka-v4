import type { AccountId } from '@haraka/core'
import type { EngineOptions } from '../core/engine.ts'
import { StoreEngine } from '../core/engine.ts'
import { engineDriver } from '../core/driver.ts'
import type { MailStoreDriver } from '../driver.ts'
import { StoreError } from '../errors.ts'
import { normalizeMailboxName } from '../names.ts'
import { MemoryTables } from './tables.ts'

export interface MemoryDriverOptions extends EngineOptions {
  readonly pageSize?: number
}

/**
 * The in-memory `MailStoreDriver`: the test kit's driver and the conformance kit's reference. Nothing is durable;
 * data lives as long as the driver object, so closing and reopening an account keeps it.
 */
export function createMemoryDriver(opts: MemoryDriverOptions = {}): MailStoreDriver {
  const accounts = new Map<AccountId, StoreEngine>()
  const pageSize = opts.pageSize ?? 500
  return {
    name: 'memory',
    capabilities: {
      acl: true,
      metadata: true,
      queryKeys: ['all', 'uid', 'flag', 'size', 'date', 'age', 'text', 'header', 'modseq', 'emailId', 'threadId'],
      sortInDriver: true,
      saveDate: true,
    },
    async open(account) {
      const engine = accounts.get(account)
      if (!engine) throw new StoreError('STORE_NO_MAILBOX', `account ${account} does not exist`)
      return engineDriver(engine, { run: async (fn) => fn(), pageSize })
    },
    async createAccount(account, init) {
      if (accounts.has(account)) throw new StoreError('STORE_EXISTS', `account ${account} exists`)
      for (const mb of init.mailboxes) normalizeMailboxName(mb.name)
      const engine = new StoreEngine(account, new MemoryTables(), opts)
      engine.init(init.mailboxes)
      accounts.set(account, engine)
    },
    async deleteAccount(account) {
      accounts.delete(account)
    },
    async *accounts() {
      const ids = [...accounts.keys()].sort()
      for (let i = 0; i < ids.length; i += pageSize) yield ids.slice(i, i + pageSize)
    },
    async migrate() {
      return { from: 1, to: 1 }
    },
    async close() {},
  }
}
