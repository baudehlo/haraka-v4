import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import { createSqliteDriver, startStoreProcesses } from '@haraka/store-sqlite'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'h4-blobpack-sf-'))

for (const fullfsync of [false, true]) {
  it(`syncFile fsyncs a file in-process (fullfsync ${fullfsync}) and fails for a missing one`, async () => {
    const root = tmp()
    const driver = createSqliteDriver({ dir: root, fullfsync })
    try {
      const files = Array.from({ length: 10 }, (_, i) => path.join(root, `seg${i}`))
      for (const f of files) fs.writeFileSync(f, 'bytes')
      await Promise.all([...files, ...files].map((f) => driver.syncFile(f)))
      await assert.rejects(driver.syncFile(path.join(root, 'missing')), { code: 'ENOENT' })
    } finally {
      await driver.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
}

it('syncFile through a store process', async () => {
  const root = tmp()
  const procs = await startStoreProcesses({
    dir: path.join(root, 'm'),
    socketDir: path.join(root, 's'),
    count: 2,
    fullfsync: true,
  })
  const client = procs.client()
  try {
    const file = path.join(root, 'seg')
    fs.writeFileSync(file, 'bytes')
    await client.syncFile(file)
    await assert.rejects(client.syncFile(path.join(root, 'missing')))
  } finally {
    await client.close()
    await procs.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
