import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { createLogger, textSink } from '@haraka/core'
import { waitFor } from '@haraka/testing'
import { supervise } from '../src/supervisor.ts'

describe('shaping backoff across supervised workers', () => {
  let dir = ''
  after(async () => {
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  })

  it("applies one worker's trigger and operator change in every worker, including one that starts later", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'haraka-v4-shaping-sup-'))
    const worker = path.join(dir, 'worker.mjs')
    const outbound = new URL('../../../services/outbound/src/tsa.ts', import.meta.url).href
    const sup = new URL('../src/supervisor.ts', import.meta.url).href
    // worker 1 reports a match on SIGHUP; each worker writes the overrides it holds, and how many workers it shares with
    await fs.writeFile(
      worker,
      `
      import fs from 'node:fs'
      import { ipcShapingBackend } from ${JSON.stringify(outbound)}
      import { WORKER_READY } from ${JSON.stringify(sup)}
      const n = process.env.HARAKA_WORKER
      const out = ${JSON.stringify(dir)} + '/w' + n + '.json'
      const backend = ipcShapingBackend()
      // write then rename: the test polls the file and must never read it half written
      backend.subscribe((o) => {
        fs.writeFileSync(out + '.tmp', JSON.stringify({ workers: process.env.HARAKA_WORKERS, o }))
        fs.renameSync(out + '.tmp', out)
      })
      process.on('SIGHUP', () => {
        if (n === '1')
          backend.report({ rule: 'site:g/0', action: 'suspend_site', source: 'a', site: 'g', threshold: 1,
            windowMs: 60000, durationMs: 600000, set: {}, text: '421 4.7.28 slow down' })
        // an operator's quarantine through worker 1's admin API
        if (n === '1')
          void backend.set({ id: 'admin:suspend_source|a|*', rule: 'admin', action: 'suspend_source', source: 'a',
            site: null, set: {}, reason: 'listed', createdAt: Date.now(), expiresAt: Date.now() + 600000, triggers: 1 })
      })
      process.on('SIGTERM', () => {
        backend.close()
        process.exit(0)
      })
      process.send?.(WORKER_READY)
      setInterval(() => {}, 1000)
      `,
    )
    const lines: string[] = []
    const log = createLogger({ sinks: [textSink((l) => void lines.push(l))], level: 'info' }, { scope: 'boot' })
    const s = supervise({ workers: 2, exec: worker, args: [], drainMs: 2000, log, mode: 'reuseport' })
    const read = async (n: number) => {
      const text = await fs.readFile(path.join(dir, `w${n}.json`), 'utf8').catch(() => '')
      const v = text ? (JSON.parse(text) as { workers: string; o: { site: string }[] }) : null
      return v && v.o.length === 2 ? v : undefined
    }
    try {
      await waitFor(() => lines.filter((l) => /worker \d ready/.test(l)).length === 2, 'two ready workers')
      s.reload()
      const w2 = await waitFor(() => read(2), "worker 2 holds the trigger's and the operator's overrides")
      assert.equal(w2.workers, '2')
      assert.deepEqual(w2.o.map((o) => o.site).toSorted(), ['g', null])
      await fs.rm(path.join(dir, 'w1.json'), { force: true })
      await s.restart()
      await waitFor(() => read(1), 'a restarted worker is brought up to date')
    } finally {
      await s.stop()
    }
  })
})
