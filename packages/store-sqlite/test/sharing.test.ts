import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createSqliteShareIndex } from '@haraka/store-sqlite'
import { shareIndexTests } from '../../../conformance/sharing/index-kit.ts'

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
