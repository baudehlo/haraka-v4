import { assertHeaderField, type HeaderEditor, type HeaderField } from '@haraka/core'
import { decodeWords } from '@haraka/message-index'

const FOLD = /\r?\n(?=[ \t])/g

/** One edit, for the transaction's change log. `index` is the field's position after an add, before a remove. */
export type HeaderChange =
  | { readonly op: 'add'; readonly index: number; readonly field: HeaderField }
  | { readonly op: 'remove'; readonly index: number; readonly field: HeaderField }

/**
 * The header block, parsed once at the end of headers (00 §3.2.3). Edits keep the live list that output uses; the
 * bytes as received stay in the body. Names match case-insensitively.
 */
export class Headers implements HeaderEditor {
  readonly #fields: HeaderField[]
  readonly #onChange: ((change: HeaderChange) => void) | undefined

  constructor(fields: HeaderField[] = [], onChange?: (change: HeaderChange) => void) {
    this.#fields = fields
    this.#onChange = onChange
  }

  /** Parses a header block (without the blank separator line); lines that are not fields are dropped. */
  static parse(block: string, onChange?: (change: HeaderChange) => void): Headers {
    const fields: HeaderField[] = []
    for (const raw of block.split(/\n(?![ \t])/)) {
      let end = raw.length
      while (end > 0 && raw.charCodeAt(end - 1) === 0x0d) end--
      const line = end === raw.length ? raw : raw.slice(0, end)
      const colon = line.indexOf(':')
      if (colon <= 0 || /[\s]/.test(line.slice(0, colon).trimEnd())) {
        const last = fields[fields.length - 1]
        if (last !== undefined && /^[ \t]/.test(line))
          fields[fields.length - 1] = { ...last, raw: `${last.raw}\r\n${line}` }
        continue
      }
      fields.push({ name: line.slice(0, colon).trimEnd(), raw: line.slice(colon + 1) })
    }
    return new Headers(fields, onChange)
  }

  get(name: string): readonly string[] {
    const lower = name.toLowerCase()
    const out: string[] = []
    for (const f of this.#fields) if (f.name.toLowerCase() === lower) out.push(unfold(f.raw))
    return out
  }

  first(name: string): string | undefined {
    const lower = name.toLowerCase()
    for (const f of this.#fields) if (f.name.toLowerCase() === lower) return unfold(f.raw)
    return undefined
  }

  decoded(name: string): readonly string[] {
    return this.get(name).map((v) => decodeWords(v))
  }

  has(name: string): boolean {
    return this.first(name) !== undefined
  }

  fields(): readonly HeaderField[] {
    return this.#fields
  }

  get size(): number {
    let n = 2
    for (const f of this.#fields) n += Buffer.byteLength(f.name) + 1 + Buffer.byteLength(f.raw) + 2
    return n
  }

  add(name: string, value: string): void {
    assertHeaderField(name, value)
    const field = { name, raw: ` ${value}` }
    this.#fields.push(field)
    this.#onChange?.({ op: 'add', index: this.#fields.length - 1, field })
  }

  prepend(name: string, value: string): void {
    assertHeaderField(name, value)
    const field = { name, raw: ` ${value}` }
    this.#fields.unshift(field)
    this.#onChange?.({ op: 'add', index: 0, field })
  }

  insert(index: number, name: string, value: string): void {
    assertHeaderField(name, value)
    const field = { name, raw: ` ${value}` }
    const at = Math.max(0, Math.min(index, this.#fields.length))
    this.#fields.splice(at, 0, field)
    this.#onChange?.({ op: 'add', index: at, field })
  }

  remove(name: string, match?: string | RegExp): number {
    const lower = name.toLowerCase()
    let removed = 0
    for (let i = this.#fields.length - 1; i >= 0; i--) {
      const f = this.#fields[i] as HeaderField
      if (f.name.toLowerCase() !== lower) continue
      if (match !== undefined && !(typeof match === 'string' ? unfold(f.raw) === match : match.test(f.raw))) continue
      this.#fields.splice(i, 1)
      this.#onChange?.({ op: 'remove', index: i, field: f })
      removed++
    }
    return removed
  }

  /** The block as it goes on the wire, with the blank separator line. */
  render(): string {
    let out = ''
    for (const f of this.#fields) out += `${f.name}:${f.raw.replace(/\r?\n/g, '\r\n')}\r\n`
    return `${out}\r\n`
  }
}

/** RFC 5322 §2.2.3 unfolding; the leading space after the colon is dropped. */
export const unfold = (raw: string): string =>
  raw
    .replace(FOLD, '')
    .replace(/^[ \t]+/, '')
    .replace(/(?<![ \t])[ \t]+$/, '')
