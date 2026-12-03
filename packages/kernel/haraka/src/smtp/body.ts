import type { BodyStreamOptions, Cancellable } from '@haraka/core'
import { type MimeBody, type MimeTree, messageIndexer } from '@haraka/message-index'
import { type HeaderChange, Headers } from './headers.ts'

const CR = 0x0d
const LF = 0x0a
const DOT = 0x2e
/** v3 `headers.max_lines` × a generous line: a header block longer than this is treated as body. */
const MAX_HEADER_BYTES = 1 << 20

const ENDING_DOT_LF = Buffer.from('.\r\n')
const ENDING_DOT_CRLF = Buffer.from('\r\n.\r\n')
const ENDING_DOT_UNIX = Buffer.from('.\n')
const ENDING_DOT_UNIX_NL = Buffer.from('\n.\n')
const SINGLE_CR = Buffer.from('\r')
const NL_CRLF = Buffer.from('\r\n')
const NL_UNIX = Buffer.from('\n')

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
  /** Linear scan state for the header/body blank line (`\r+\n`, including sSMTP/PHP 8 `\r\r\n`, v3 #3649). */
  #lineBegin = 0
  #lineOnlyCr = true
  #lineCrCount = 0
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
   * Scans the new chunk in linear time for a blank line (`\r+\n`: `\r\n`, or `\r\r\n` from sSMTP / PHP 8 mail(),
   * v3 #3649), keeping state across chunk boundaries without copying. Lines are found with `indexOf`; only the leading
   * CRs of each line are looked at.
   */
  #findSeparator(from: number, chunk: Buffer): void {
    const limit = Math.min(chunk.length, MAX_HEADER_BYTES - from)
    for (let start = 0; start < limit; ) {
      const nl = chunk.indexOf(LF, start)
      const end = nl < 0 || nl >= limit ? limit : nl
      for (let i = start; this.#lineOnlyCr && i < end; i++) {
        if (chunk[i] === CR) this.#lineCrCount++
        else this.#lineOnlyCr = false
      }
      if (end === limit) return
      if (this.#lineOnlyCr && this.#lineCrCount >= 1) {
        this.#parseHeaders(this.#lineBegin, from + nl + 1)
        return
      }
      this.#lineBegin = from + nl + 1
      this.#lineOnlyCr = true
      this.#lineCrCount = 0
      start = nl + 1
    }
  }

  #parseHeaders(end: number, bodyStart: number): void {
    this.#bodyStart = bodyStart
    this.#parsed = true
    this.#headers = Headers.parse(this.#slice(0, end).toString('utf8'), this.#onChange)
  }

  #slice(start: number, end: number): Buffer {
    if (this.#chunks.length === 1) return (this.#chunks[0] as Buffer).subarray(start, end)
    const all = Buffer.concat(this.#chunks, this.#size)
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
    // Fast path: raw single-chunk body with no transforms and no header re-rendering.
    if (
      opts.edited === false &&
      opts.lineEndings !== 'lf' &&
      !opts.dotStuffed &&
      !opts.endingDot &&
      this.#chunks.length === 1
    ) {
      const c = this.#chunks[0] as Buffer
      return opts.skipHeaders ? c.subarray(this.#bodyStart) : c
    }
    const bufs: Buffer[] = []
    let total = 0
    for (const b of transform(this.#parts(opts), opts)) {
      bufs.push(b)
      total += b.length
    }
    if (bufs.length === 0) return Buffer.alloc(0)
    if (bufs.length === 1) return bufs[0] as Buffer
    return Buffer.concat(bufs, total)
  }

  replaceBody(bytes: Uint8Array): void {
    const head = this.#slice(0, this.#bodyStart)
    const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.#chunks.length = 0
    this.#chunks.push(Buffer.concat([head, body], head.length + body.length))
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
    let last = LF
    for (const p of parts) {
      if (p.length === 0) continue
      last = p[p.length - 1] as number
      yield p
    }
    if (opts.endingDot) yield last === LF ? ENDING_DOT_LF : ENDING_DOT_CRLF
    return
  }
  let lineStart = true
  let pendingCr = false
  for (const p of parts) {
    const len = p.length
    if (len === 0) continue
    // Worst case: every byte is a bare LF (expanded to CRLF) or leading dot (doubled) + 1 carried CR.
    const out = Buffer.allocUnsafe(len * 2 + 1)
    let w = 0
    for (let i = 0; i < len; i++) {
      const b = p[i] as number
      if (pendingCr) {
        pendingCr = false
        if (b === LF) {
          if (!lf) out[w++] = CR
          out[w++] = LF
          lineStart = true
          continue
        }
        // RFC 5321 §2.3.8: a peer may end a line at a bare CR, so on the wire it ends one, and a dot after it is stuffed
        if (stuff) {
          if (!lf) out[w++] = CR
          out[w++] = LF
          lineStart = true
        } else {
          out[w++] = CR
          lineStart = false
        }
      }
      if (b === CR) {
        pendingCr = true
        continue
      }
      if (b === LF) {
        if (!lf) out[w++] = CR
        out[w++] = LF
        lineStart = true
        continue
      }
      if (lineStart && b === DOT && stuff) out[w++] = DOT
      lineStart = false
      out[w++] = b
    }
    if (w > 0) yield out.subarray(0, w)
  }
  if (pendingCr) {
    lineStart = stuff
    yield stuff ? (lf ? NL_UNIX : NL_CRLF) : SINGLE_CR
  }
  if (opts.endingDot) {
    if (lf) yield lineStart ? ENDING_DOT_UNIX : ENDING_DOT_UNIX_NL
    else yield lineStart ? ENDING_DOT_LF : ENDING_DOT_CRLF
  }
}
