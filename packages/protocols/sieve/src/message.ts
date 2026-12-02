import { hasControl } from '@haraka/core'
import { decodeWords, type MessageIndex, type MimePart, messageIndexer, parseAddresses } from '@haraka/message-index'

/** One header field as it appears in the message; `raw` is the whole field (name, colon, value, folds), no CRLF. */
export interface HeaderField {
  readonly name: string
  readonly raw: string
}

export interface ParsedAddress {
  /** `local@domain`, or the local part alone when there is no domain. */
  readonly address: string
  readonly localpart: string
  readonly domain: string | null
}

const latin1 = new TextDecoder('latin1')
const utf8 = new TextDecoder('utf-8')

/** UTF-8 when valid, else ISO-8859-1, so 8-bit headers in legacy charsets stay readable byte for byte. */
export function decodeBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return latin1.decode(bytes)
  }
}

/** Offset of the first body byte: after the blank line (`\r*\n`, including sSMTP/PHP 8 `\r\r\n`), or the whole message. */
export function headerEnd(bytes: Uint8Array): { readonly header: number; readonly body: number } {
  let lineBegin = 0
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0x0a) continue
    let blank = true
    for (let j = lineBegin; j < i; j++) {
      if (bytes[j] !== 0x0d) {
        blank = false
        break
      }
    }
    if (blank) return { header: lineBegin, body: i + 1 }
    lineBegin = i + 1
  }
  return { header: bytes.length, body: bytes.length }
}

export function parseHeaderFields(text: string): HeaderField[] {
  const out: { name: string; raw: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line === '') continue
    const last = out.at(-1)
    if ((line[0] === ' ' || line[0] === '\t') && last) {
      last.raw += `\r\n${line}`
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    out.push({ name: line.slice(0, colon).trim(), raw: line })
  }
  return out
}

/** RFC 5228 §5.7: unfolded, RFC 2047-decoded, leading and trailing whitespace removed. */
export function fieldValue(field: HeaderField): string {
  const value = field.raw.slice(field.raw.indexOf(':') + 1).replace(/[\r\n]/g, '')
  return decodeWords(value).trim()
}

/** RFC 5228 §5.1: the address test only reads headers that carry address lists. */
export const ADDRESS_HEADERS = new Set([
  'from',
  'sender',
  'reply-to',
  'to',
  'cc',
  'bcc',
  'resent-from',
  'resent-sender',
  'resent-to',
  'resent-cc',
  'resent-bcc',
  'return-path',
  'delivered-to',
  'envelope-to',
  'x-original-to',
  'disposition-notification-to',
  'original-recipient',
  'errors-to',
  'mail-followup-to',
  'mail-reply-to',
])

/** Mailboxes of an address list; group names are skipped, the members kept (RFC 5228 §5.1). */
export function addressesOf(value: string): ParsedAddress[] {
  const out: ParsedAddress[] = []
  for (const a of parseAddresses(value)) {
    if (a.mailbox === null || a.host === null) continue
    if (a.mailbox === 'MISSING_MAILBOX' || a.mailbox === 'SYNTAX_ERROR') continue
    // a quoted local part may hold a line break; such an address would break any header or command it reaches
    if (hasControl(a.mailbox)) continue
    const domain = a.host === 'MISSING_DOMAIN' || a.host === '' ? null : a.host
    out.push({ address: domain === null ? a.mailbox : `${a.mailbox}@${domain}`, localpart: a.mailbox, domain })
  }
  return out
}

/** An envelope address: `local@domain`, empty for the null reverse-path. */
export function splitAddress(address: string): ParsedAddress {
  const at = address.lastIndexOf('@')
  if (at < 0) return { address, localpart: address, domain: null }
  return { address, localpart: address.slice(0, at), domain: address.slice(at + 1) }
}

/** A message as Sieve sees it. Immutable: editheader works on a copy of `headers` inside one run. */
export class SieveMessage {
  readonly bytes: Uint8Array
  readonly size: number
  readonly bodyStart: number
  readonly headers: readonly HeaderField[]
  #root: MimePart | undefined

  constructor(bytes: Uint8Array, index?: MessageIndex) {
    this.bytes = bytes
    this.size = index?.size ?? bytes.length
    const end = headerEnd(bytes)
    this.bodyStart = end.body
    this.headers = parseHeaderFields(decodeBytes(bytes.subarray(0, end.header)))
    this.#root = index?.root
  }

  /** The message with another header block: what stores and redirects carry after editheader. */
  withHeaders(fields: readonly HeaderField[]): Uint8Array {
    const head = new TextEncoder().encode(`${fields.map((h) => `${h.raw}\r\n`).join('')}\r\n`)
    const body = this.bytes.subarray(this.bodyStart)
    const out = new Uint8Array(head.length + body.length)
    out.set(head)
    out.set(body, head.length)
    return out
  }

  get root(): MimePart {
    if (!this.#root) {
      const b = messageIndexer.builder()
      b.push(this.bytes)
      this.#root = b.end({ blob: '' as never, internalDate: 0 }).root
    }
    return this.#root
  }

  rawBody(): string {
    return decodeBytes(this.bytes.subarray(this.bodyStart))
  }

  text(start: number, end: number): string {
    return decodeBytes(this.bytes.subarray(start, end))
  }

  /** A part's body with its transfer encoding removed and text converted from its charset. */
  decodedText(part: MimePart): string {
    const raw = this.bytes.subarray(part.body.start, part.body.end)
    const bytes = transferDecode(raw, part.transferEncoding)
    return charsetDecode(bytes, part.contentType.params.charset)
  }
}

export function transferDecode(raw: Uint8Array, encoding: string): Uint8Array {
  if (encoding === 'base64')
    return new Uint8Array(Buffer.from(latin1.decode(raw).replace(/[^A-Za-z0-9+/]/g, ''), 'base64'))
  if (encoding === 'quoted-printable') return qpDecode(raw)
  return raw
}

function qpDecode(raw: Uint8Array): Uint8Array {
  const out: number[] = []
  const hex = (c: number | undefined) => {
    if (c === undefined) return -1
    if (c >= 0x30 && c <= 0x39) return c - 0x30
    if (c >= 0x41 && c <= 0x46) return c - 0x37
    if (c >= 0x61 && c <= 0x66) return c - 0x57
    return -1
  }
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] as number
    if (c !== 0x3d) {
      out.push(c)
      continue
    }
    const a = hex(raw[i + 1])
    const b = hex(raw[i + 2])
    if (a >= 0 && b >= 0) {
      out.push(a * 16 + b)
      i += 2
      continue
    }
    // soft line break: "=" then optional whitespace, then the line end
    let j = i + 1
    while (raw[j] === 0x20 || raw[j] === 0x09) j++
    if (raw[j] === 0x0d && raw[j + 1] === 0x0a) i = j + 1
    else if (raw[j] === 0x0a) i = j
    else if (j >= raw.length) i = j
    else out.push(c)
  }
  return new Uint8Array(out)
}

/** RFC 5173 §5: unknown or broken charsets are read as UTF-8 with replacement characters. */
export function charsetDecode(bytes: Uint8Array, charset: string | undefined): string {
  if (!charset) return decodeBytes(bytes)
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return utf8.decode(bytes)
  }
}
