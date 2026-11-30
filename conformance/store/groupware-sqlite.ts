import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AccountId } from '@haraka/core'
import { StoreError } from '@haraka/store'
import { createSqliteDriver, type SqliteDriver } from '@haraka/store-sqlite'
import type { GroupwareHarness } from './groupware-kit.ts'

/** The mail account file the groupware tables live in; `StoreService.ensureAccount` in production. */
export const ensureSqliteAccount = (driver: () => SqliteDriver) => (account: AccountId) =>
  driver()
    .createAccount(account, { mailboxes: [{ name: 'INBOX', specialUse: [] }] })
    .catch((err: unknown) => {
      if (!(err instanceof StoreError && err.code === 'STORE_EXISTS')) throw err
    })

/** store-sqlite in-process, one temporary directory per instance. */
export const sqliteGroupwareHarness: GroupwareHarness = {
  name: 'sqlite',
  durable: true,
  async open(opts = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-d3-sqlite-'))
    const make = () => createSqliteDriver({ dir, ...(opts.pageSize ? { pageSize: opts.pageSize } : {}) })
    let driver = make()
    return {
      get driver() {
        return driver.groupware
      },
      ensureAccount: ensureSqliteAccount(() => driver),
      async restart() {
        await driver.close()
        driver = make()
        return driver.groupware
      },
      async destroy() {
        await driver.close()
        fs.rmSync(dir, { recursive: true, force: true })
      },
    }
  },
}
