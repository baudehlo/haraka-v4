import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createSqliteShareIndex } from '@haraka/store-sqlite'
import { shareIndexTests } from '../../../conformance/sharing/index-kit.ts'
import { sharingRowsTests } from '../../../conformance/sharing/rows-kit.ts'
import { sharingTests } from '../../../conformance/sharing/invariants-kit.ts'
import { matrixTests } from '../../../conformance/sharing/matrix-kit.ts'
import { sqliteSharingHarness } from '../../../conformance/sharing/world.ts'

shareIndexTests('sqlite', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-s1-index-'))
  const index = createSqliteShareIndex(path.join(dir, 'sharing.sqlite'))
  return {
    index,
    async destroy() {
      await index.close()
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
})

sharingTests(sqliteSharingHarness)
matrixTests(sqliteSharingHarness)

sharingRowsTests('sqlite', async () => {
  const parts = await sqliteSharingHarness.open()
  // groupware lives in the mail account's file
  await parts.driver.createAccount('alice' as never, { mailboxes: [{ name: 'INBOX', specialUse: [] }] })
  return { groupware: parts.groupware, destroy: () => parts.destroy() }
})
