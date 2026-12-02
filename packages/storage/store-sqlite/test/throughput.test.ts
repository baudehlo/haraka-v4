import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import type { AccountId, BlobId, MailboxId } from '@haraka/core'
import { createSqliteDriver, createStoreClient, SQLITE_CAPABILITIES, serveDriver } from '@haraka/store-sqlite'
import { buildFixtureIndex } from '../../../../conformance/store/fixture-index.ts'
import { message } from '../../../../conformance/store/kit.ts'

const BLOB = 'a'.repeat(64) as BlobId
const BODY = 'x'.repeat(10 * 1024)

/**
 * Regression for the store-process APPEND rate with fullfsync: 10 KB messages make 13 KB requests, more than a macOS
 * unix socket buffers, and the F_FULLFSYNC used to run inside COMMIT on the loop, so every group held one call
 * (~160 msg/s). Groups must now batch. The rate is reported, not asserted: test files run in parallel on a shared
 * machine; `conformance/blob/pack-bench.ts --full --fullfsync` measures it.
 */
for (const accounts of [1, 8]) {
  it(`fullfsync APPEND through the RPC batches across requests: ${accounts} account(s)`, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'h4-blobpack-tp-'))
    const driver = createSqliteDriver({ dir: root, fullfsync: true })
    const socket = path.join(root, 's.sock')
    const server = await serveDriver(driver, socket)
    const client = createStoreClient({ sockets: [socket], capabilities: SQLITE_CAPABILITIES })
    try {
      const targets: { d: Awaited<ReturnType<typeof client.open>>; inbox: MailboxId }[] = []
      for (let i = 0; i < accounts; i++) {
        const account = `tp${i}` as AccountId
        await client.createAccount(account, { mailboxes: [{ name: 'INBOX', specialUse: [] }] })
        const d = await client.open(account)
        targets.push({ d, inbox: ((await d.mailboxes()).find((m) => m.name === 'INBOX') as { id: MailboxId }).id })
      }
      const before = driver.stats()
      let n = 0
      const end = Date.now() + 2000
      const t0 = performance.now()
      await Promise.all(
        Array.from({ length: 64 }, async (_, w) => {
          const target = targets[w % targets.length] as (typeof targets)[number]
          while (Date.now() < end) {
            const bytes = Buffer.from(message(n++, {}, BODY))
            await target.d.append(target.inbox, [
              { blob: BLOB, index: buildFixtureIndex(bytes, BLOB, 0), flags: [], internalDate: 0 },
            ])
          }
        }),
      )
      const rate = n / ((performance.now() - t0) / 1000)
      const after = driver.stats()
      const perCommit = (after.calls - before.calls) / (after.commits - before.commits)
      t.diagnostic(`${Math.round(rate)} msg/s, ${perCommit.toFixed(1)} calls per commit`)
      assert.ok(perCommit >= 4, `calls per commit ${perCommit}`)
    } finally {
      await client.close()
      await new Promise((r) => server.close(r))
      await driver.close()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
}
