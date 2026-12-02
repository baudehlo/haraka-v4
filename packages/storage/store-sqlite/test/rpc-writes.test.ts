import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { LineReader } from '../src/codec.ts'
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

  it('splits streamed chunks into newline-terminated lines', () => {
    const reader = new LineReader()
    const lines: string[] = []
    reader.push('hel', (l) => lines.push(l))
    reader.push('lo\nwor', (l) => lines.push(l))
    reader.push('ld\n', (l) => lines.push(l))
    assert.deepEqual(lines, ['hello', 'world'])
  })
})
