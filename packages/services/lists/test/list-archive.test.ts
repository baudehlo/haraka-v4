import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Principal } from '@haraka/auth'
import type { AccountId } from '@haraka/core'
import { StoreError } from '@haraka/store'
import { CAST } from '../../../../conformance/sharing/principals.ts'
import { memorySharingHarness, openWorld } from '../../../../conformance/sharing/world.ts'
import { listArchive } from '../src/list-archive.ts'
import { listSettings, listSettingsDefaults } from '../src/settings.ts'
import { mail } from './support.ts'

const noMailbox = (err: unknown) => err instanceof StoreError && err.code === 'STORE_NO_MAILBOX'

describe("a list's archive in its own account", () => {
  it('is created on setup, shared read-only with the members unless off, and keeps and counts posts', async () => {
    const w = await openWorld(memorySharingHarness)
    try {
      const list = { ...CAST.list, account: 'all' as AccountId } as unknown as Principal
      w.principals.set(list)
      w.principals.set({ ...CAST.carol, memberOf: [list.id] })
      const archive = listArchive({ mail: w.store, sharing: w.sharing, directory: {}, now: () => 1_000 })
      const settings = (archiveAccess: string) =>
        listSettings({ archive: true, archiveAccess }, listSettingsDefaults(list.id))
      await archive.setup(list, settings('members'))
      assert.equal(await archive.posts(list), 0)
      await archive.append(list, Buffer.from(mail({ From: 'alice@t1.example', Subject: 'Plans' })))
      assert.equal(await archive.posts(list), 1)

      const carol = await w.actor('carol')
      const member = await w.sharing.openMail(carol, 'all' as AccountId)
      const [inbox] = await member.mailboxes()
      assert.deepEqual([inbox?.name, inbox?.myRights], ['INBOX', 'lrs'])
      assert.equal((await member.status(inbox?.id as never)).messages, 1)
      await member.close()
      await assert.rejects(w.sharing.openMail(await w.actor('bob'), 'all' as AccountId), noMailbox)

      await archive.setup(list, settings('off'))
      await assert.rejects(w.sharing.openMail(carol, 'all' as AccountId), noMailbox)
      await archive.setup(list, settings('public'))
      assert.equal((await w.sharing.accounts(carol)).length, 2)
    } finally {
      await w.close()
    }
  })

  it('gives a list saved without an account one through the directory; without that it refuses', async () => {
    const w = await openWorld(memorySharingHarness)
    try {
      const list = CAST.list as unknown as Principal
      const on = listSettings({ archive: true }, listSettingsDefaults(list.id))
      const given = { ...list, account: 'given' as AccountId }
      w.principals.set(given)
      const directory = { admin: { upsertPrincipal: async () => given } } as never
      await listArchive({ mail: w.store, sharing: w.sharing, directory }).setup(list, on)
      assert.equal(await listArchive({ mail: w.store, sharing: w.sharing, directory }).posts(given), 0)

      const none = listArchive({ mail: w.store, sharing: w.sharing, directory: {} })
      await assert.rejects(none.setup(list, on), { code: 'LIST_INVALID' })
      assert.equal(await none.posts(list), 0)
      await assert.rejects(none.append(list, Buffer.from('x')), /list all has no store account/)
    } finally {
      await w.close()
    }
  })
})
