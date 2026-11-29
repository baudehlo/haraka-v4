import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { runQueueCrashLoop } from '../../../conformance/server/queue/crash-kit.ts'
import { createFsQueueStore } from '../src/index.ts'
import { parseName, TMP_PREFIX } from '../src/qfile.ts'

const HOST_MODULE = path.join(import.meta.dirname, 'fixtures', 'fs-host.ts')
const ITERATIONS = Number(process.env.QUEUE_CRASH_ITERATIONS ?? 5)

/** After a kill and a reopen: every file parses, no id has two current files, temp files are gone. */
async function verifyDir(dir: string): Promise<string[]> {
  const failures: string[] = []
  const ids = new Map<string, string>()
  for (const file of await fs.readdir(dir)) {
    if (file.startsWith(TMP_PREFIX)) failures.push(`temp file left after reopen: ${file}`)
    else if (file.startsWith('error.')) failures.push(`unreadable file: ${file}`)
    else if (file !== '.suspended.json') {
      const parsed = parseName(file)
      if (parsed?.kind !== 'native') failures.push(`unexpected file ${file}`)
      else if (ids.has(parsed.name.id)) failures.push(`${parsed.name.id} in ${file} and ${ids.get(parsed.name.id)}`)
      else ids.set(parsed.name.id, file)
    }
  }
  return failures
}

test(`fs queue: kill -9 under enqueue and delivery load loses no acknowledged item (${ITERATIONS} kills)`, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'haraka-v4-queue-crash-'))
  try {
    const result = await runQueueCrashLoop({
      module: HOST_MODULE,
      ref: dir,
      iterations: ITERATIONS,
      async inspect() {
        const store = createFsQueueStore({ dir, watch: false, rescanMs: 0 })
        await store.opened
        return store
      },
      verify: () => verifyDir(dir),
    })
    assert.deepEqual(result.failures, [])
    assert.equal(result.iterations, ITERATIONS)
    assert.ok(result.ledger.counts.enqueue > 0)
    if (process.env.QUEUE_CRASH_ITERATIONS) {
      process.stdout.write(
        `${JSON.stringify({ iterations: result.iterations, meanKillMs: result.meanKillMs, ...result.ledger.counts, acked: result.ledger.acked.size, completed: result.ledger.completed.size })}\n`,
      )
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
