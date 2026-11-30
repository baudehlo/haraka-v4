import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import type { AccountId } from '@haraka/core'
import { storeServiceRef } from '@haraka/store'
import { start } from './support.ts'

const pipes = () => process.getActiveResourcesInfo().filter((r) => r === 'PipeWrap').length

describe('store service in store processes', () => {
  it('drain closes its store client and stops the processes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-store-service-'))
    try {
      const before = pipes()
      const s = await start({
        services: ['store'],
        store: {
          main: { driver: 'sqlite', blob: 'memory', search: 'none' },
          sqlite: { dir: path.join(dir, 'accounts') },
          processes: { count: 1 },
        },
      })
      await s.server.services.get(storeServiceRef).ensureAccount('alice' as AccountId)
      assert.ok(pipes() > before)
      await s.stop()
      // a destroyed socket and an exited child's IPC pipe release their handles on a later loop turn
      for (let i = 0; i < 100 && pipes() > before; i++) await new Promise((r) => setTimeout(r, 20))
      assert.equal(pipes(), before)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
