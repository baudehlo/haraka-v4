import type { BodyStreamOptions, Cancellable } from '@haraka/core'
import { type MimeBody, type MimeTree, messageIndexer } from '@haraka/message-index'
import { type HeaderChange, Headers } from './headers.ts'

const SEPARATOR = Buffer.from('\r\n\r\n')
const EMPTY_TAIL = Buffer.alloc(0)
/** v3 `headers.max_lines` × a generous line: a header block longer than this is treated as body. */
const MAX_HEADER_BYTES = 1 << 20

/**
 * Bytes of message bodies held in memory by all SMTP sessions of one process. A transaction that cannot take more is
 * answered 452 at end of data: without it, concurrent DATA of maximum-size messages exhausts the process memory.
 */
export class BodyBudget {
  readonly max: number
  #used = 0

  /** `max` 0: no limit. */
  constructor(max: number) {
    this.max = max
  }

  get used(): number {
    return this.#used
  }

  take(n: number): boolean {
    if (this.max > 0 && this.#used + n > this.max) return false
    this.#used += n
    return true
  }

  release(n: number): void {
    this.#used -= n
  }
}

/**
 * The message during and after DATA (00 §3.2.3): the chunks the engine handed over, kept as received (dot-unstuffed,
 * CRLF), headers parsed once when the blank line arrives. Every `stream()` is an independent reader.
 */
export class MessageBody implements MimeBody {
  readonly #chunks: Buffer[] = []
  #size = 0
  #complete = false
  /** Offset of the first body byte, after the blank line; 0 until the header block is parsed. */
  #bodyStart = 0
  #parsed = false
  /** The last bytes scanned for the blank line: it may start in one chunk and end in the next. */
  #tail: Buffer = EMPTY_TAIL
  #headers: Headers | null = null
  #tree: Promise<MimeTree> | null = null
  readonly #onChange: ((change: HeaderChange) => void) | undefined

  constructor(onChange?: (change: HeaderChange) => void) {
    this.#onChange = onChange
  }

  get size(): number {
    return this.#size
  }

  get complete(): boolean {
    return this.#complete
  }

  /** Spooling to disk above a threshold is not built yet: bodies stay in memory. */
  get spooled(): boolean {
    return false
  }

  get headers(): Headers {
    this.#headers ??= new Headers([], this.#onChange)
    return this.#headers
  }

  /** True once the header block has been parsed. */
  get headersParsed(): boolean {
    return this.#parsed
  }

  push(chunk: Uint8Array): void {
    if (chunk.length === 0) return
    const buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    const before = this.#size
    this.#chunks.push(buf)
    this.#size += buf.length
    if (!this.#parsed && before < MAX_HEADER_BYTES) this.#findSeparator(before, buf)
  }

  end(): void {
    this.#complete = true
    if (!this.#parsed) this.#parseHeaders(this.#size, this.#size)
  }

  /**
   * Looks for the blank line in the new chunk and the 3 bytes before it only, so a header block that arrives in many
   * small chunks costs linear time (re-reading the whole head per chunk was quadratic up to MAX_HEADER_BYTES).
   */
  #findSeparator(from: number, chunk: Buffer): void {
    const probe = this.#tail.length ? Buffer.concat([this.#tail, chunk]) : chunk
    const base = from - this.#tail.length
    if (base === 0 && probe.length >= 2 && probe[0] === 0x0d && probe[1] === 0x0a) {
      this.#parseHeaders(0, 2)
      return
    }
    const at = probe.indexOf(SEPARATOR)
    if (at >= 0 && base + at + 4 <= MAX_HEADER_BYTES) {
      this.#parseHeaders(base + at, base + at + 4)
      return
    }
    this.#tail = Buffer.from(probe.subarray(Math.max(0, probe.length - 3)))
  }

  #parseHeaders(end: number, bodyStart: number): void {
    this.#bodyStart = bodyStart
    this.#parsed = true
    this.#headers = Headers.parse(this.#slice(0, end).toString('utf8'), this.#onChange)
  }

  #slice(start: number, end: number): Buffer {
    if (this.#chunks.length === 1) return (this.#chunks[0] as Buffer).subarray(start, end)
    const all = Buffer.concat(this.#chunks)
    this.#chunks.length = 0
    this.#chunks.push(all)
    return all.subarray(start, end)
  }

  /** The raw bytes in `[start, end)` as received. */
  *#range(start: number, end: number): Generator<Buffer> {
    let pos = 0
    for (const c of this.#chunks) {
      const cEnd = pos + c.length
      if (cEnd > start && pos < end) yield c.subarray(Math.max(0, start - pos), Math.min(c.length, end - pos))
      pos = cEnd
      if (pos >= end) return
    }
  }

  *#parts(opts: BodyStreamOptions): Generator<Buffer> {
    const bodyStart = this.#bodyStart
    if (opts.edited === false) {
      yield* this.#range(opts.skipHeaders ? bodyStart : 0, this.#size)
      return
    }
    if (!opts.skipHeaders) yield Buffer.from(this.headers.render())
    yield* this.#range(bodyStart, this.#size)
  }

  stream(opts: BodyStreamOptions = {}): ReadableStream<Uint8Array> {
    const parts = transform(this.#parts(opts), opts)
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = parts.next()
        if (next.done) controller.close()
        else controller.enqueue(next.value)
      },
    })
  }

  async bytes(opts: BodyStreamOptions = {}, signal?: Cancellable): Promise<Uint8Array> {
    signal?.throwIfAborted()
    return Buffer.concat([...transform(this.#parts(opts), opts)])
  }

  replaceBody(bytes: Uint8Array): void {
    const head = this.#slice(0, this.#bodyStart)
    this.#chunks.length = 0
    this.#chunks.push(Buffer.concat([head, Buffer.from(bytes)]))
    this.#size = (this.#chunks[0] as Buffer).length
    this.#tree = null
  }

  mime(signal?: Cancellable): Promise<MimeTree> {
    this.#tree ??= messageIndexer.tree(
      (range) => {
        const it = this.#range(range.start, range.end)
        return new ReadableStream<Uint8Array>({
          pull(controller) {
            const next = it.next()
            if (next.done) controller.close()
            else controller.enqueue(next.value)
          },
        })
      },
      this.#size,
      signal,
    )
    return this.#tree
  }
}

/** Line-ending conversion, dot-stuffing and the end dot, across chunk boundaries. */
function* transform(parts: Iterable<Buffer>, opts: BodyStreamOptions): Generator<Buffer> {
  const lf = opts.lineEndings === 'lf'
  const stuff = opts.dotStuffed === true
  if (!lf && !stuff) {
    let last = 0x0a
    for (const p of parts) {
      if (p.length === 0) continue
      last = p[p.length - 1] as number
      yield p
    }
    if (opts.endingDot) yield Buffer.from(last === 0x0a ? '.\r\n' : '\r\n.\r\n')
    return
  }
  let lineStart = true
  let pendingCr = false
  const eol = lf ? '\n' : '\r\n'
  for (const p of parts) {
    let out = ''
    for (const ch of p.toString('latin1')) {
      if (pendingCr) {
        pendingCr = false
        if (ch === '\n') {
          out += eol
          lineStart = true
          continue
        }
        out += '\r'
        lineStart = false
      }
      if (ch === '\r') {
        pendingCr = true
        continue
      }
      if (ch === '\n') {
        out += eol
        lineStart = true
        continue
      }
      if (lineStart && ch === '.' && stuff) out += '.'
      lineStart = false
      out += ch
    }
    if (out !== '') yield Buffer.from(out, 'latin1')
  }
  if (pendingCr) yield Buffer.from('\r')
  if (opts.endingDot) yield Buffer.from(lineStart ? `.${eol}` : `${eol}.${eol}`)
}
