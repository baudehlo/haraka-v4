import { spawn } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { it } from 'node:test'
import assert from 'node:assert/strict'
import type { BlobId } from '@haraka/core'
import { killHard, withoutCoverage } from '../../../../conformance/lib/spawn.ts'
import { listAll, readAll } from '../../../../conformance/store/blob-kit.ts'
import { createFsBlobStore, type FsBlobStore } from '../src/index.ts'

const writer = path.join(import.meta.dirname, 'fixtures', 'crash-writer.ts')

async function runAndKill(dir: string, acknowledged: Map<BlobId, number>): Promise<void> {
  const child = spawn(process.execPath, [writer, dir], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: withoutCoverage(process.env),
  })
  const ready = new Promise((resolve) => child.once('message', resolve))
  child.on('message', (m: { id?: BlobId; size: number }) => {
    if (m.id) acknowledged.set(m.id, m.size)
  })
  await ready
  await sleep(randomInt(50, 400))
  await killHard(child)
}

async function intact(store: FsBlobStore, id: BlobId): Promise<boolean> {
  const bytes = await readAll(await store.get(id))
  return createHash('sha256').update(bytes).digest('hex') === id
}

it('kill -9 while writing: every acknowledged blob survives intact; sweep removes the rest', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'haraka-v4-blob-fs-crash-'))
  const acknowledged = new Map<BlobId, number>()
  for (let i = 0; i < 5; i++) {
    await runAndKill(dir, acknowledged)
    const store = await createFsBlobStore({ dir })
    for (const [id, size] of acknowledged) {
      assert.equal(await store.size(id), size, `acknowledged ${id} after kill ${i}`)
      assert.ok(await intact(store, id), `${id} hashes to its id`)
    }
    for (const id of await listAll(store)) assert.ok(await intact(store, id), `listed ${id} hashes to its id`)
    const stray = (await fs.readdir(dir)).filter((n) => n !== 'tmp' && !/^[0-9a-f]{2}$/.test(n))
    assert.deepEqual(stray, [])
  }
  // durability is what the loop checks; how many blobs fit before each kill depends on machine load
  assert.ok(acknowledged.size > 0, `wrote ${acknowledged.size} blobs`)
  const store = await createFsBlobStore({ dir })
  const tmpLeft = (await fs.readdir(path.join(dir, 'tmp'))).length
  const unacknowledged = (await listAll(store)).filter((id) => !acknowledged.has(id)).length
  t.diagnostic(`acknowledged ${acknowledged.size}, unacknowledged blobs ${unacknowledged}, tmp files ${tmpLeft}`)
  await sleep(5)
  await store.sweep((id) => acknowledged.has(id), { graceMs: 0 })
  assert.deepEqual(new Set(await listAll(store)), new Set(acknowledged.keys()))
  assert.deepEqual(await fs.readdir(path.join(dir, 'tmp')), [])
  await fs.rm(dir, { recursive: true, force: true })
})
