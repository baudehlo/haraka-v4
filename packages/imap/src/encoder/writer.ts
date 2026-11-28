import type { EncoderOptions } from '../responses.ts'
import { encodeMutf7 } from '../parser/mutf7.ts'

const ASTRING = new Uint8Array(256)
for (let c = 0x21; c < 0x7f; c++) ASTRING[c] = 1
for (const c of '(){%*"\\') ASTRING[c.charCodeAt(0)] = 0

const utf8 = new TextEncoder()

export type Output = Uint8Array | ReadableStream<Uint8Array>

/** Collects output bytes; a stream ends the current chunk so it is written in place, with backpressure. */
export class Writer {
  readonly opts: EncoderOptions
  readonly #out: Output[] = []
  #buf: number[] = []

  constructor(opts: EncoderOptions) {
    this.opts = opts
  }

  raw(s: string): this {
    for (let i = 0; i < s.length; i++) this.#buf.push(s.charCodeAt(i))
    return this
  }

  bytes(b: Uint8Array): this {
    for (const x of b) this.#buf.push(x)
    return this
  }

  stream(s: ReadableStream<Uint8Array>): this {
    this.#flush()
    this.#out.push(s)
    return this
  }

  #flush(): void {
    if (this.#buf.length) this.#out.push(Uint8Array.from(this.#buf))
    this.#buf = []
  }

  done(): Output[] {
    this.#flush()
    return this.#out
  }

  /** Text for resp-text and the like: one line; non-ASCII only once UTF-8 is allowed (RFC 9051 §9 `text`). */
  text(s: string): this {
    let line = ''
    for (const ch of s) {
      const c = ch.codePointAt(0) as number
      line += c === 0 || c === 0x0a || c === 0x0d ? ' ' : c > 0x7f && !this.opts.utf8 ? '?' : ch
    }
    return this.bytes(utf8.encode(line))
  }

  /** string = quoted / literal: quoted when it fits, a literal otherwise. */
  string(value: string | Uint8Array): this {
    const b = typeof value === 'string' ? utf8.encode(value) : value
    if (quotable(b, this.opts)) return this.#quoted(b)
    return this.literal(b, false)
  }

  nstring(value: string | Uint8Array | null): this {
    return value === null ? this.raw('NIL') : this.string(value)
  }

  /** astring = atom / string; never the bare atom NIL, which a client could read as nil. */
  astring(value: string | Uint8Array): this {
    const b = typeof value === 'string' ? utf8.encode(value) : value
    if (b.length && b.every((c) => ASTRING[c] === 1) && !(b.length === 3 && /^nil$/i.test(String.fromCharCode(...b))))
      return this.bytes(b)
    return this.string(b)
  }

  /** A mailbox name in this session's form: UTF-8 under UTF8=ACCEPT/IMAP4rev2, modified UTF-7 otherwise. */
  mailbox(name: string): this {
    return this.astring(this.opts.utf8 ? name : encodeMutf7(name))
  }

  #quoted(b: Uint8Array): this {
    this.#buf.push(0x22)
    for (const c of b) {
      if (c === 0x22 || c === 0x5c) this.#buf.push(0x5c)
      this.#buf.push(c)
    }
    this.#buf.push(0x22)
    return this
  }

  /** `{n}` CRLF bytes, or literal8 `~{n}`. */
  literal(b: Uint8Array, binary: boolean): this {
    return this.raw(`${binary ? '~' : ''}{${b.length}}\r\n`).bytes(b)
  }

  /** A section body: NIL, a buffered literal, or a streamed one of `size` bytes. */
  body(data: Uint8Array | ReadableStream<Uint8Array> | null, size: number, binary: boolean): this {
    if (data === null) return this.raw('NIL')
    if (data instanceof Uint8Array) return this.literal(data, binary && data.includes(0))
    return this.raw(`${binary ? '~' : ''}{${size}}\r\n`).stream(data)
  }

  list<T>(items: readonly T[], each: (item: T) => void, sep = ' '): this {
    this.raw('(')
    items.forEach((item, i) => {
      if (i) this.raw(sep)
      each(item)
    })
    return this.raw(')')
  }

  /** NIL for an empty list (body-fld-param, env addresses). */
  nlist<T>(items: readonly T[] | null, each: (item: T) => void): this {
    return items?.length ? this.list(items, each) : this.raw('NIL')
  }
}

/** QUOTED-CHAR: no CR, LF or NUL; 8-bit only as valid UTF-8 with UTF-8 on; and short enough. */
function quotable(b: Uint8Array, opts: EncoderOptions): boolean {
  if (b.length > opts.maxQuoted) return false
  let high = false
  for (const c of b) {
    if (c === 0 || c === 0x0a || c === 0x0d) return false
    if (c > 0x7f) high = true
  }
  if (!high) return true
  if (!opts.utf8) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b)
    return true
  } catch {
    return false
  }
}
