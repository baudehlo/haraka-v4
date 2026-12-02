import { GroupwareError, type GroupwareErrorCode, type InvalidDataReason, UidConflictError } from '@haraka/groupware'
import { StoreError, type StoreErrorCode } from '@haraka/store'

/**
 * JSON for the store-process RPC, plus the types the store API carries that JSON lacks: bigint (MODSEQ), Uint8Array
 * (METADATA values), Uint32Array (UID lists) and Map (quota resources). Tagged objects use `$`-keys, which no store
 * type has. The tags are applied and removed by a walk in JS, not by a JSON.stringify replacer or JSON.parse reviver:
 * those call back into JS for every key, and decoding is about 4× faster without the reviver (docs/p-perf).
 */
export function encode(value: unknown): string {
  return JSON.stringify(tag(value))
}

function tag(v: unknown): unknown {
  if (typeof v === 'bigint') return { $b: `${v}` }
  if (v === null || typeof v !== 'object') return v
  if (v instanceof Uint32Array) return { $u32: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') }
  if (v instanceof Uint8Array) return { $u8: Buffer.from(v).toString('base64') }
  if (v instanceof Map) return { $m: [...v].map(tag) }
  if (Array.isArray(v)) return v.map(tag)
  // Date and the like: JSON.stringify calls their toJSON
  if (typeof (v as { toJSON?: unknown }).toJSON === 'function') return v
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(v)) out[k] = tag((v as Record<string, unknown>)[k])
  return out
}

export function decode(text: string): unknown {
  return untag(JSON.parse(text))
}

function untag(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = untag(v[i])
    return v
  }
  if ('$b' in v) return BigInt(v.$b as string)
  if ('$u8' in v) return new Uint8Array(Buffer.from(v.$u8 as string, 'base64'))
  if ('$u32' in v) {
    const b = Buffer.from(v.$u32 as string, 'base64')
    return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  }
  if ('$m' in v) return new Map(untag(v.$m) as [unknown, unknown][])
  const o = v as Record<string, unknown>
  for (const k of Object.keys(o)) {
    const x = o[k]
    const y = untag(x)
    // a define, not an assignment: a `__proto__` key from JSON.parse is an own property
    if (y !== x) Object.defineProperty(o, k, { value: y, writable: true, enumerable: true, configurable: true })
  }
  return v
}

export interface WireError {
  readonly code: string
  readonly message: string
  readonly temporary: boolean
  /** GroupwareError only. */
  readonly reason?: InvalidDataReason | null
  /** UidConflictError only. */
  readonly uid?: string
  readonly existing?: UidConflictError['existing']
}

export function toWire(err: unknown): WireError {
  if (err instanceof UidConflictError)
    return {
      code: err.code,
      message: err.message,
      temporary: false,
      // the constructor writes `UID <uid> is already used by <name>`
      uid: err.message.slice(4, -` is already used by ${err.existing.name}`.length),
      existing: err.existing,
    }
  if (err instanceof GroupwareError)
    return { code: err.code, message: err.message, temporary: err.temporary, reason: err.reason }
  if (err instanceof StoreError) return { code: err.code, message: err.message, temporary: err.temporary }
  return { code: 'STORE_UNAVAILABLE', message: err instanceof Error ? err.message : String(err), temporary: true }
}

export function fromWire(e: WireError): StoreError | GroupwareError {
  if (e.existing) return new UidConflictError(e.uid as string, e.existing)
  if (e.code.startsWith('GW_'))
    return new GroupwareError(e.code as GroupwareErrorCode, e.message, {
      temporary: e.temporary,
      ...(e.reason ? { reason: e.reason } : {}),
    })
  return new StoreError(e.code as StoreErrorCode, e.message, { temporary: e.temporary })
}

/** Splits a byte stream into newline-terminated frames. */
export class LineReader {
  #buf = ''
  push(chunk: string, onLine: (line: string) => void): void {
    this.#buf += chunk
    let at = this.#buf.indexOf('\n')
    while (at >= 0) {
      onLine(this.#buf.slice(0, at))
      this.#buf = this.#buf.slice(at + 1)
      at = this.#buf.indexOf('\n')
    }
  }
}
