import {
  GroupwareError,
  type GroupwareErrorCode,
  type InvalidDataReason,
  UidConflictError,
} from '@haraka/groupware'
import { StoreError, type StoreErrorCode } from '@haraka/store'

/**
 * JSON for the store-process RPC, plus the types the store API carries that JSON lacks: bigint (MODSEQ), Uint8Array
 * (METADATA values), Uint32Array (UID lists) and Map (quota resources). Tagged objects use `$`-keys, which no store
 * type has.
 */
export function encode(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, key, v) {
    const raw = this[key]
    if (typeof raw === 'bigint') return { $b: `${raw}` }
    if (raw instanceof Uint32Array)
      return { $u32: Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('base64') }
    if (raw instanceof Uint8Array) return { $u8: Buffer.from(raw).toString('base64') }
    if (raw instanceof Map) return { $m: [...raw] }
    return v
  })
}

export function decode(text: string): unknown {
  return JSON.parse(text, (_, v) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
    if ('$b' in v) return BigInt(v.$b)
    if ('$u8' in v) return new Uint8Array(Buffer.from(v.$u8, 'base64'))
    if ('$u32' in v) {
      const b = Buffer.from(v.$u32, 'base64')
      return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
    }
    if ('$m' in v) return new Map(v.$m)
    return v
  })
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
