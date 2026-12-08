import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { queueStoreRef } from '@haraka/queue'
import { createServer as createMta } from 'haraka'
import { createServer } from 'haraka-suite'
import { recordSink } from './support.ts'

const http = { main: { enabled: false } }

describe('queue.ini store selection', () => {
  it('store = sqlite opens the SQLite queue in [sqlite] dir; a file queue left behind is named at start', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-queue-sqlite-'))
    const old = path.join(dir, 'queue')
    fs.mkdirSync(old)
    fs.writeFileSync(path.join(old, 'q4_4_A.1_1_R_0_0_0_-'), '')
    const log = recordSink()
    const server = await createServer({
      config: {
        http,
        queue: { main: { store: 'sqlite', dir: old }, sqlite: { dir: path.join(dir, 'sq') } },
      },
      log: { sinks: [log], level: 'debug' },
    })
    try {
      const queue = server.services.get(queueStoreRef)
      assert.equal(queue.name, 'sqlite')
      assert.equal((await queue.stats()).items, 0)
      assert.equal(fs.existsSync(path.join(dir, 'sq', 'queue.sqlite')), true)
      assert.match(log.text(), /file queue .*queue is not empty \(1 entries\) and its mail is not delivered/)
    } finally {
      await server.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('store = sqlite without haraka-suite is refused', async () => {
    await assert.rejects(createMta({ config: { http, queue: { main: { store: 'sqlite' } } } }), {
      code: 'CONFIG_INVALID',
      message: /store = sqlite needs haraka-suite/,
    })
  })

  it('the file queue stays the default', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-queue-fs-'))
    const log = recordSink()
    const server = await createMta({
      config: { http, queue: { main: { dir: path.join(dir, 'queue') } } },
      log: { sinks: [log], level: 'debug' },
    })
    try {
      assert.equal(server.services.get(queueStoreRef).name, 'fs')
      assert.doesNotMatch(log.text(), /is not empty/)
    } finally {
      await server.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
