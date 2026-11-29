import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { blobCrashTest } from '../../../conformance/blob/crash-kit.ts'

const ITERATIONS = Number(process.env.CRASH_ITERATIONS ?? 5)
const host = path.join(import.meta.dirname, '..', '..', '..', 'conformance', 'blob', 'pack-host.ts')

it(`kill -9 of three writers and a compacting sweeper sharing one pack: ${ITERATIONS} iterations`, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'haraka-v4-pack-crash-'))
  try {
    const result = await blobCrashTest({ module: host, dir, iterations: ITERATIONS })
    assert.deepEqual(result.failures, [])
    assert.equal(result.iterations, ITERATIONS)
    assert.ok(result.acked > ITERATIONS * 10, JSON.stringify(result))
    t.diagnostic(JSON.stringify(result))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
