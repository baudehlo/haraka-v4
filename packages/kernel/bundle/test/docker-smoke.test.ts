import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SMOKE_PORTS, smokeRunArgs, smokeSummary } from '../../../../conformance/admin/docker/smoke.ts'

test('docker smoke runner: hardened run arguments and the summary (the container run itself is manual)', () => {
  const args = smokeRunArgs('haraka:4', 'vol')
  for (const flag of ['--read-only', '--cap-drop', 'no-new-privileges:true']) assert.ok(args.includes(flag), flag)
  assert.equal(args.at(-1), 'haraka:4')
  assert.equal(args.filter((a) => a.startsWith('127.0.0.1::')).length, SMOKE_PORTS.length)
  assert.equal(
    smokeSummary([
      { step: 'a', ok: true, detail: '' },
      { step: 'b', ok: false, detail: 'why' },
    ]),
    'ok   a\nFAIL b: why',
  )
})
