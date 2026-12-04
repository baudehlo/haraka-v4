import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import type { BodyStreamOptions } from '@haraka/core'
import { BodyBudget, MessageBody } from '../src/smtp/body.ts'
import { FRAME, Spool, spoolFiles } from '../src/smtp/spool.ts'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-spool-test-'))
after(() => fs.rmSync(tmp, { recursive: true, force: true }))

const all = async (it: AsyncIterable<Buffer>) => {
  const parts: Buffer[] = []
  for await (const c of it) parts.push(c)
  return Buffer.concat(parts)
}
const text = async (s: ReadableStream<Uint8Array>) => {
  const parts: Uint8Array[] = []
  for await (const c of s) parts.push(c)
  return Buffer.concat(parts)
}
const dir = () => fs.mkdtempSync(path.join(tmp, 'd-'))

/** Swaps the file seam for one test. */
async function withOpen<T>(open: typeof spoolFiles.open, fn: () => Promise<T>): Promise<T> {
  const real = spoolFiles.open
  spoolFiles.open = open
  try {
    return await fn()
  } finally {
    spoolFiles.open = real
  }
}

/** A file kept under its name, so the test can read and damage what the spool wrote. */
const visible = (name: string) => () => fsp.open(name, 'w+')

/** The real file, with every write held until `open()`. */
function gated() {
  const realOpen = spoolFiles.open
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const open: typeof spoolFiles.open = async (d) => {
    const real = await realOpen(d)
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'writev')
          return async (...args: Parameters<typeof real.writev>) => {
            await gate
            return target.writev(...args)
          }
        const v = Reflect.get(target, prop, receiver)
        return typeof v === 'function' ? v.bind(target) : v
      },
    })
  }
  return { open, release: () => release() }
}

describe('Spool', () => {
  it('reads back what it wrote, in any range, before and after end, from an unlinked file', async () => {
    const d = dir()
    const s = new Spool(d)
    const data = randomBytes(FRAME * 3 + 1234)
    for (let off = 0; off < data.length; off += 7777) s.write(data.subarray(off, off + 7777))
    assert.equal(s.size, data.length)
    assert.deepEqual(await all(s.read(10, FRAME * 2 + 5)), data.subarray(10, FRAME * 2 + 5))
    assert.deepEqual(await all(s.read(FRAME * 3, data.length)), data.subarray(FRAME * 3), 'the frame still filling')
    await s.end()
    assert.equal(s.backlog, 0)
    assert.deepEqual(fs.readdirSync(d), [], 'no name on disk')
    assert.deepEqual(await all(s.read(0, data.length)), data)
    assert.deepEqual(await all(s.read(FRAME * 3, data.length)), data.subarray(FRAME * 3))
    assert.deepEqual(await all(s.read(FRAME, FRAME)), Buffer.alloc(0))
    await s.close()
    await s.close()
    await assert.rejects(all(s.read(0, 10)))
  })

  it('writes only ciphertext, and a damaged or cut frame fails to read', async () => {
    const name = path.join(dir(), 'kept')
    await withOpen(visible(name), async () => {
      const s = new Spool(tmp)
      const marker = Buffer.from('PLAINTEXT-MARKER '.repeat(8000))
      s.write(marker)
      await s.end()
      const raw = fs.readFileSync(name)
      assert.equal(raw.includes('PLAINTEXT-MARKER'), false)
      assert.equal(raw.length, marker.length + 3 * 16, 'a 16-byte tag per frame')
      const fd = fs.openSync(name, 'r+')
      fs.writeSync(fd, Buffer.from([(raw[FRAME + 16 + 100] as number) ^ 1]), 0, 1, FRAME + 16 + 100)
      // OpenSSL's wording differs by version (Node 27: "bad decrypt")
      await assert.rejects(all(s.read(FRAME + 16, FRAME + 20)))
      assert.equal((await all(s.read(0, 10))).toString(), 'PLAINTEXT-')
      fs.ftruncateSync(fd, raw.length - 4)
      fs.closeSync(fd)
      await assert.rejects(all(s.read(marker.length - 1, marker.length)))
      await s.close()
    })
  })

  it('reports an open failure: writes are dropped, end rejects, readers fail', async () => {
    const s = new Spool(path.join(tmp, 'missing', 'dir'))
    s.write(Buffer.from('x'.repeat(FRAME + 1)))
    await assert.rejects(s.end(), /ENOENT/)
    assert.match(String(s.error), /ENOENT/)
    s.write(Buffer.from('more'))
    assert.equal(s.size, FRAME + 1)
    await s.drained(0)
    await assert.rejects(all(s.read(0, 1)))
    await s.close()
  })

  it('reports a write failure', async () => {
    const d = dir()
    const ro = path.join(d, 'ro')
    fs.writeFileSync(ro, '')
    await withOpen(
      () => fsp.open(ro, 'r'),
      async () => {
        const s = new Spool(d)
        s.write(randomBytes(FRAME * 2))
        await assert.rejects(s.end())
        assert.equal(s.backlog, 0)
        await s.close()
      },
    )
  })

  it('reports a short write', async () => {
    const realOpen = spoolFiles.open
    await withOpen(
      async (d) => {
        const real = await realOpen(d)
        return new Proxy(real, {
          get(target, prop) {
            if (prop === 'writev') return async () => ({ bytesWritten: 1, buffers: [] })
            const v = Reflect.get(target, prop)
            return typeof v === 'function' ? v.bind(target) : v
          },
        })
      },
      async () => {
        const s = new Spool(dir())
        s.write(randomBytes(FRAME))
        await assert.rejects(s.end(), /short write \(1 of 65552 bytes\)/)
        await s.close()
      },
    )
  })

  it('holds its backlog in memory while the disk is slow, and drained() waits for it', async () => {
    const g = gated()
    await withOpen(g.open, async () => {
      const s = new Spool(dir())
      s.write(randomBytes(FRAME * 40))
      let done = false
      const drained = s.drained(FRAME * 4).then(() => {
        done = true
      })
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(done, false)
      assert.equal(s.backlog, FRAME * 40)
      g.release()
      await drained
      assert.ok(s.backlog <= FRAME * 4)
      const closing = s.close()
      await closing
      await s.drained(0)
    })
  })
})

const message = (n: number) =>
  Buffer.from(
    `Subject: spooled\r\nX-Two: a\r\n folded\r\n\r\n` +
      Array.from({ length: n }, (_, i) => `${i % 7 === 0 ? '.' : ''}line ${i}\r${i % 5 === 0 ? '' : '\n'}`).join('') +
      'tail\r',
  )

const OPTIONS: BodyStreamOptions[] = [
  {},
  { edited: false },
  { skipHeaders: true },
  { skipHeaders: true, edited: false },
  { lineEndings: 'lf' },
  { dotStuffed: true, endingDot: true },
  { lineEndings: 'lf', dotStuffed: true, endingDot: true, skipHeaders: true },
  { endingDot: true },
]

function fill(b: MessageBody, bytes: Buffer, chunk: number) {
  for (let off = 0; off < bytes.length; off += chunk) assert.equal(b.push(bytes.subarray(off, off + chunk)), true)
}

describe('MessageBody spooled', () => {
  it('reads the same bytes as a body in memory, for every option, chunking and threshold', async () => {
    const bytes = message(20_000)
    const ram = new MessageBody()
    fill(ram, bytes, 4096)
    await ram.end()
    ram.headers.add('X-Edit', 'yes')
    for (const [after, chunk] of [
      [0, 1000],
      [10, 65_536],
      [50_000, 3],
    ] as const) {
      const d = dir()
      const b = new MessageBody(undefined, { after, dir: d })
      fill(b, bytes.subarray(0, 200_000), chunk)
      fill(b, bytes.subarray(200_000), 65_536)
      assert.equal(b.spooled, true)
      await b.end()
      assert.equal(b.failed, null)
      b.headers.add('X-Edit', 'yes')
      assert.deepEqual(fs.readdirSync(d), [])
      for (const o of OPTIONS) {
        assert.deepEqual(await text(b.stream(o)), await text(ram.stream(o)), JSON.stringify({ after, chunk, o }))
        assert.deepEqual(Buffer.from(await b.bytes(o)), Buffer.from(await ram.bytes(o)))
      }
      assert.equal(JSON.stringify(await b.mime()), JSON.stringify(await ram.mime()))
      const ac = new AbortController()
      ac.abort()
      await assert.rejects(b.bytes({}, ac.signal))
      await b.dispose()
      await assert.rejects(b.bytes())
    }
  })

  it('stops a reader early without reading the rest', async () => {
    const b = new MessageBody(undefined, { after: 0, dir: dir() })
    fill(b, message(30_000), 65_536)
    await b.end()
    const reader = b.stream().getReader()
    assert.equal((await reader.read()).done, false)
    await reader.cancel()
    await b.dispose()
  })

  it('moves to the spool when the process budget is full, and returns its bytes', async () => {
    const budget = new BodyBudget(100)
    const b = new MessageBody(undefined, { after: 1 << 20, dir: dir() }, budget)
    b.push(Buffer.from('Subject: x\r\n\r\n'))
    assert.equal(budget.used, 14)
    b.push(Buffer.from('y'.repeat(200)))
    assert.equal(b.spooled, true)
    assert.equal(budget.used, 0)
    await b.end()
    assert.equal(Buffer.from(await b.bytes({ skipHeaders: true })).toString(), 'y'.repeat(200))
    await b.dispose()
    // spooling off (v3 spool_after = -1): the chunk is refused
    const never = new MessageBody(undefined, { after: -1, dir: '' }, budget)
    await never.drained(0)
    assert.equal(never.push(Buffer.from('x'.repeat(90))), true)
    assert.equal(never.push(Buffer.from('x'.repeat(20))), false)
    await never.dispose()
    assert.equal(budget.used, 0)
  })

  it('reports a spool that cannot be written', async () => {
    const b = new MessageBody(undefined, { after: 0, dir: path.join(tmp, 'nope') })
    b.push(Buffer.from('Subject: x\r\n\r\nbody'))
    await b.end()
    assert.match(String(b.failed), /ENOENT/)
    assert.equal(b.backlog, 0)
    await b.dispose()
  })

  it('leaves the spool for a replaced body', async () => {
    const b = new MessageBody(undefined, { after: 0, dir: dir() })
    fill(b, message(100), 50)
    await b.end()
    b.replaceBody(Buffer.from('new body\r\n'))
    assert.equal(b.spooled, false)
    assert.equal(Buffer.from(await b.bytes()).toString(), 'Subject: spooled\r\nX-Two: a\r\n folded\r\n\r\nnew body\r\n')
  })

  it('splits a header block without a blank line at 1 MiB, spooled or not', async () => {
    const line = Buffer.from(`X-Long: ${'x'.repeat(54)}\r\n`)
    const big = Buffer.concat([...Array.from({ length: (1 << 20) / 64 + 1 }, () => line), Buffer.from('end')])
    for (const b of [new MessageBody(undefined, { after: 0, dir: dir() }), new MessageBody()]) {
      fill(b, big, 10_000)
      await b.end()
      assert.equal(b.headers.get('x-long').length, (1 << 20) / 64)
      assert.equal(Buffer.from(await b.bytes({ skipHeaders: true })).toString(), `${line}end`)
      assert.deepEqual(Buffer.from(await b.bytes({ edited: false })), big)
      await b.dispose()
    }
    const noLf = new MessageBody(undefined, { after: 0, dir: dir() })
    fill(noLf, Buffer.alloc((1 << 20) + 10, 0x61), 65_536)
    await noLf.end()
    assert.equal(noLf.headers.fields().length, 0)
    assert.equal((await noLf.bytes({ skipHeaders: true })).length, (1 << 20) + 10)
    await noLf.dispose()
  })

  it('keeps the backlog in memory while the disk is slow', async () => {
    const g = gated()
    await withOpen(g.open, async () => {
      const b = new MessageBody(undefined, { after: 0, dir: dir() })
      fill(b, message(50_000), 65_536)
      assert.ok(b.backlog > 0)
      let drained = false
      const waiting = b.drained(FRAME).then(() => {
        drained = true
      })
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(drained, false)
      g.release()
      await waiting
      await b.end()
      assert.equal(b.backlog, 0)
      await b.dispose()
    })
  })
})
