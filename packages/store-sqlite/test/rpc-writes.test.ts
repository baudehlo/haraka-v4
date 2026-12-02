import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { lineWriter } from '../src/rpc.ts'

describe('store RPC writes', () => {
  it('sends the lines of one loop turn as one write, in order', async () => {
    const writes: string[] = []
    const write = lineWriter({ write: (s: string) => writes.push(s) > 0 })
    write('a\n')
    write('b\n')
    await Promise.resolve()
    write('c\n')
    assert.deepEqual(writes, [])
    await new Promise((resolve) => setImmediate(resolve))
    write('d\n')
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(writes, ['a\nb\nc\n', 'd\n'])
  })
})
