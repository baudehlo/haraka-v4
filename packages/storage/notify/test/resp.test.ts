import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type net from 'node:net'
import { createOutbox, lineSplitter } from '../src/link.ts'
import { createRespParser, encodeCommand, RespError } from '../src/resp.ts'

describe('RESP2', () => {
  it('encodes commands as arrays of bulk strings, counting bytes', () => {
    assert.equal(encodeCommand(['PUBLISH', 'ch', 'ä']), '*3\r\n$7\r\nPUBLISH\r\n$2\r\nch\r\n$2\r\nä\r\n')
  })

  it('parses every reply type, across chunk boundaries', () => {
    const wire = Buffer.from(
      '+OK\r\n-ERR bad\r\n:42\r\n$-1\r\n*-1\r\n$6\r\nhällo\r\n*2\r\n*1\r\n:1\r\n$0\r\n\r\n',
      'utf8',
    )
    for (const size of [1, 3, wire.length]) {
      const parse = createRespParser()
      const values = []
      for (let i = 0; i < wire.length; i += size) values.push(...parse(wire.subarray(i, i + size)))
      assert.deepEqual(values, ['OK', new RespError('ERR bad'), 42, null, null, 'hällo', [[1], '']])
      assert.ok(values[1] instanceof RespError)
    }
  })

  it('rejects an unknown type byte', () => {
    assert.throws(() => createRespParser()(Buffer.from('?\r\n')), RespError)
  })
})

describe('link helpers', () => {
  it('splits lines across chunks and multi-byte characters, and refuses an unbounded line', () => {
    const lines: string[] = []
    const split = lineSplitter((l) => lines.push(l), 16)
    const bytes = Buffer.from('ä1\n\nb', 'utf8')
    split(bytes.subarray(0, 1))
    split(bytes.subarray(1))
    split(Buffer.from('2\n'))
    assert.deepEqual(lines, ['ä1', 'b2'])
    assert.throws(() => split(Buffer.from('x'.repeat(17))), /line too long/)
    assert.throws(() => lineSplitter(() => undefined, 8)(Buffer.from(`${'y'.repeat(9)}\n`)), /line too long/)
  })

  it('queues while down, drops the oldest beyond the limit, flushes in order', () => {
    const outbox = createOutbox(() => undefined, 2)
    for (const s of ['a', 'b', 'c']) outbox.send(s)
    assert.equal(outbox.size, 2)
    const written: string[] = []
    outbox.flush({ write: (s: string) => written.push(s) } as unknown as net.Socket)
    assert.deepEqual(written, ['b', 'c'])
    assert.equal(outbox.size, 0)
  })
})
