import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { build } from '../../tools/build.ts'
import { runInherit } from '../../tools/lib/process.ts'
import { tmpDir, writeTree } from '../support/tmp.ts'

describe('build', () => {
  it('runs tsc per package and loads each emitted entry', async () => {
    const dir = tmpDir('build')
    writeTree(dir, {
      'ok/tsconfig.build.json': '{}',
      'broken/tsconfig.build.json': '{}',
      'unloadable/tsconfig.build.json': '{}',
      'no-config/src/index.ts': '',
    })
    const emitted: Record<string, string> = { ok: 'export const a = 1\n', unloadable: 'throw new Error("boom")\n' }
    const failures = await build(dir, async (_cmd, args) => {
      const name = path.basename(path.dirname(args.at(-1) as string))
      if (name === 'broken') return 2
      writeTree(dir, { [`${name}/dist/index.js`]: emitted[name] as string })
      return 0
    })
    assert.deepEqual(failures, ['broken: tsc failed', 'unloadable: dist/index.js does not load: boom'])
  })
})

describe('runInherit', () => {
  it('resolves with the exit code, 1 for a signal, and rejects when the command is missing', async () => {
    assert.equal(await runInherit(process.execPath, ['-e', 'process.exit(3)']), 3)
    assert.equal(await runInherit(process.execPath, ['-e', 'process.kill(process.pid, "SIGKILL")']), 1)
    await assert.rejects(runInherit(path.join(tmpDir('x'), 'missing'), []), /ENOENT/)
    assert.ok(fs.existsSync(process.execPath))
  })
})
