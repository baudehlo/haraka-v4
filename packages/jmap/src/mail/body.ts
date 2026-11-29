import { TextDecoder } from 'node:util'
import type { Cancellable } from '@haraka/core'
import type { JmapBodyPart, MessageIndex, MimePart } from '@haraka/message-index'
import type { AccountStore } from '@haraka/store'

/** The MIME part a JMAP partId (the IMAP section; `1` for a single-part message) names. */
export function mimePart(root: MimePart, partId: string): MimePart | null {
  if (partId === '1' && root.children.length === 0 && !root.message) return root
  const walk = (p: MimePart): MimePart | null => {
    if (p.section === partId) return p
    for (const c of [...p.children, ...(p.message ? [p.message] : [])]) {
      const found = walk(c)
      if (found) return found
    }
    return null
  }
  return walk(root)
}

export function jmapParts(root: JmapBodyPart): Map<string, JmapBodyPart> {
  const out = new Map<string, JmapBodyPart>()
  const walk = (p: JmapBodyPart) => {
    if (p.partId !== null) out.set(p.partId, p)
    for (const c of p.subParts ?? []) walk(c)
  }
  walk(root)
  return out
}

export async function readAll(stream: ReadableStream<Uint8Array>, limit = Number.POSITIVE_INFINITY): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
    if (size >= limit) {
      await reader.cancel()
      break
    }
  }
  return Buffer.concat(chunks)
}

/** Transfer-decoded bytes of one part. */
export async function partBytes(
  store: AccountStore,
  index: MessageIndex,
  part: MimePart,
  signal?: Cancellable,
): Promise<Buffer> {
  const stream = await store.openPart(
    { blob: index.blob, start: part.body.start, end: part.body.end, decode: true, encoding: part.transferEncoding },
    signal,
  )
  return readAll(stream)
}

export interface BodyValue {
  readonly value: string
  readonly isEncodingProblem: boolean
  readonly isTruncated: boolean
}

function decoderFor(charset: string | null): { decoder: TextDecoder; known: boolean } {
  const label = (charset ?? 'utf-8').trim().toLowerCase()
  try {
    return {
      decoder: new TextDecoder(label === 'us-ascii' || label === 'ascii' ? 'windows-1252' : label, { fatal: true }),
      known: true,
    }
  } catch {
    return { decoder: new TextDecoder('utf-8', { fatal: true }), known: false }
  }
}

/** Cuts a string to at most `max` UTF-8 bytes without splitting a character. */
export function truncateUtf8(text: string, max: number): { text: string; truncated: boolean } {
  const bytes = Buffer.from(text)
  if (bytes.length <= max) return { text, truncated: false }
  let end = max
  while (end > 0 && ((bytes[end] as number) & 0xc0) === 0x80) end--
  return { text: bytes.subarray(0, end).toString('utf8'), truncated: true }
}

/** RFC 8621 §4.1.4 EmailBodyValue: decoded to text; undecodable bytes become U+FFFD and flag the problem. */
export function bodyValue(bytes: Uint8Array, charset: string | null, max: number | null): BodyValue {
  const { decoder, known } = decoderFor(charset)
  let value: string
  let problem = !known
  try {
    value = decoder.decode(bytes)
  } catch {
    problem = true
    value = new TextDecoder(known ? decoder.encoding : 'utf-8').decode(bytes)
  }
  const cut = max ? truncateUtf8(value, max) : { text: value, truncated: false }
  return { value: cut.text, isEncodingProblem: problem, isTruncated: cut.truncated }
}

/** Content-Transfer-Encoding decoding for bytes already in memory (Email/parse). */
export function decodeTransfer(bytes: Uint8Array, encoding: string): Uint8Array {
  const enc = encoding.toLowerCase()
  if (enc === 'base64') return new Uint8Array(Buffer.from(Buffer.from(bytes).toString('latin1'), 'base64'))
  if (enc !== 'quoted-printable') return bytes
  const text = Buffer.from(bytes)
    .toString('latin1')
    // RFC 2045 §6.7 (3): trailing whitespace on a line is transport padding
    .replace(/[ \t]+(?=\r?\n|$)/g, '')
    .replace(/=\r?\n/g, '')
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    const hex = text[i] === '=' ? text.slice(i + 1, i + 3) : ''
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      out.push(Number.parseInt(hex, 16))
      i += 2
    } else out.push(text.charCodeAt(i) & 0xff)
  }
  return Uint8Array.from(out)
}
