import { randomBytes } from 'node:crypto'
import { isObject } from '../args.ts'
import { invalidProperties, SetError } from '../errors.ts'
import { type HeaderForm, parseHeaderProperty } from './headers.ts'

/** Resolves a blobId the client referenced to its bytes, or null when the account cannot see it. */
export type BlobSource = (blobId: string) => Promise<Uint8Array | null>

const CRLF = '\r\n'

const isAscii = (s: string) => [...s].every((ch) => ch.charCodeAt(0) < 0x80)

/** RFC 2047 B-encoded words of at most 75 characters, never splitting a UTF-8 sequence. */
export function encodeWords(text: string): string {
  const words: string[] = []
  let chunk = ''
  for (const ch of text) {
    if (Buffer.byteLength(chunk + ch) > 45) {
      words.push(chunk)
      chunk = ''
    }
    chunk += ch
  }
  if (chunk) words.push(chunk)
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join(' ')
}

/** Unstructured text (Subject, Comments): plain when ASCII, else encoded words. */
export function encodeText(text: string): string {
  return isAscii(text) && !/=\?/.test(text) ? text : encodeWords(text)
}

const ATEXT = /^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]+$/

/** A display name as an RFC 5322 phrase: atoms, a quoted string, or encoded words. */
export function encodePhrase(name: string): string {
  if (!isAscii(name)) return encodeWords(name)
  if (ATEXT.test(name) && !/^ | $| {2}/.test(name)) return name
  return `"${name.replace(/(["\\])/g, '\\$1')}"`
}

export interface AddressInput {
  readonly name?: string | null
  readonly email: string
}

export const formatAddress = (a: AddressInput) => (a.name ? `${encodePhrase(a.name)} <${a.email}>` : a.email)

/** RFC 5322 §3.3 date-time from an RFC 3339 date keeping its offset. */
export function rfc5322Date(date: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)$/i.exec(date)
  if (!m) throw invalidProperties(['sentAt'], 'sentAt must be an RFC 3339 date')
  const [, y, mo, d, h, mi, s, z] = m as unknown as string[]
  const zone = (z as string).toUpperCase() === 'Z' ? '+0000' : (z as string).replace(':', '')
  const local = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)))
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][local.getUTCDay()]
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(mo) - 1]
  return `${day}, ${Number(d)} ${month} ${y} ${h}:${mi}:${s} ${zone}`
}

/** Folds a header line at whitespace so lines stay within 78 characters where possible (RFC 5322 §2.2.3). */
export function fold(line: string): string {
  if (line.length <= 78) return line
  const out: string[] = []
  let rest = line
  while (rest.length > 78) {
    let at = rest.lastIndexOf(' ', 78)
    if (at <= 0) at = rest.indexOf(' ', 78)
    if (at <= 0) break
    out.push(rest.slice(0, at))
    rest = rest.slice(at)
  }
  out.push(rest)
  return out.join(CRLF)
}

function invalid(property: string, why: string): never {
  throw invalidProperties([property], why)
}

const addressList = (property: string, v: unknown): AddressInput[] => {
  if (!Array.isArray(v) || !v.every((a) => isObject(a) && typeof a.email === 'string'))
    invalid(property, 'must be a list of EmailAddress')
  for (const a of v as AddressInput[])
    if (/[\r\n<>]/.test(a.email) || (a.name && /[\r\n]/.test(a.name))) invalid(property, 'bad address')
  return v as AddressInput[]
}

/** The header value (after `Name:`) of a typed form (RFC 8621 §4.1.2). */
export function formatForm(property: string, form: HeaderForm, value: unknown): string {
  switch (form) {
    case 'Raw':
      if (typeof value !== 'string' || /\r\n(?![ \t])|\r(?!\n)|(?<!\r)\n/.test(value))
        invalid(property, 'bad raw value')
      return value
    case 'Text':
      if (typeof value !== 'string' || /[\r\n]/.test(value)) invalid(property, 'must be a string')
      return ` ${encodeText(value)}`
    case 'Addresses':
      return ` ${addressList(property, value).map(formatAddress).join(', ')}`
    case 'GroupedAddresses': {
      if (!Array.isArray(value)) invalid(property, 'must be a list of groups')
      return ` ${(value as { name: string | null; addresses: unknown }[])
        .map((g) => {
          const list = addressList(property, g.addresses).map(formatAddress).join(', ')
          return g.name === null ? list : `${encodePhrase(g.name)}: ${list};`
        })
        .join(', ')}`
    }
    case 'MessageIds':
      if (!Array.isArray(value) || !value.every((id) => typeof id === 'string' && /^[^<>\s]+$/.test(id)))
        invalid(property, 'must be a list of message ids')
      return ` ${(value as string[]).map((id) => `<${id}>`).join(' ')}`
    case 'Date':
      if (typeof value !== 'string') invalid(property, 'must be a Date')
      return ` ${rfc5322Date(value)}`
    case 'URLs':
      if (!Array.isArray(value) || !value.every((u) => typeof u === 'string' && !/[\s<>]/.test(u)))
        invalid(property, 'must be a list of URLs')
      return ` ${(value as string[]).map((u) => `<${u}>`).join(', ')}`
  }
}

const CONVENIENCE: Readonly<Record<string, [string, HeaderForm]>> = {
  from: ['From', 'Addresses'],
  sender: ['Sender', 'Addresses'],
  replyTo: ['Reply-To', 'Addresses'],
  to: ['To', 'Addresses'],
  cc: ['Cc', 'Addresses'],
  bcc: ['Bcc', 'Addresses'],
  subject: ['Subject', 'Text'],
  sentAt: ['Date', 'Date'],
  messageId: ['Message-ID', 'MessageIds'],
  inReplyTo: ['In-Reply-To', 'MessageIds'],
  references: ['References', 'MessageIds'],
}

/** Header lines from an object's `headers`, `header:*` and (for the top level) convenience properties. */
function headerLines(obj: Readonly<Record<string, unknown>>, convenience: boolean): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = []
  const add = (property: string, name: string, value: string) => {
    if (name.toLowerCase() === 'content-transfer-encoding')
      invalid(property, 'Content-Transfer-Encoding is set by the server')
    out.push({ name, value })
  }
  const claimed = new Map<string, string>()
  const claim = (property: string, name: string) => {
    const lower = name.toLowerCase()
    const other = claimed.get(lower)
    if (other !== undefined && other !== property) invalid(property, `${name} is also set by ${other}`)
    claimed.set(lower, property)
  }
  if (obj.headers !== undefined && obj.headers !== null) {
    if (!Array.isArray(obj.headers) || !obj.headers.every((h) => isObject(h) && typeof h.name === 'string'))
      invalid('headers', 'must be a list of EmailHeader')
    for (const h of obj.headers as { name: string; value: unknown }[]) {
      if (!/^[\x21-\x39\x3b-\x7e]+$/.test(h.name)) invalid('headers', `bad header name ${h.name}`)
      claim('headers', h.name)
      add('headers', h.name, formatForm('headers', 'Raw', h.value))
    }
  }
  for (const [property, value] of Object.entries(obj)) {
    if (!property.startsWith('header:')) continue
    const prop = parseHeaderProperty(property)
    claim(property, prop.name)
    const values = prop.all ? (Array.isArray(value) ? value : invalid(property, 'must be a list')) : [value]
    for (const v of values) add(property, prop.name, formatForm(property, prop.form, v))
  }
  if (convenience)
    for (const [property, [name, form]] of Object.entries(CONVENIENCE)) {
      const value = obj[property]
      if (value === undefined || value === null) continue
      claim(property, name)
      add(property, name, formatForm(property, form, value))
    }
  return out
}

export interface PartInput {
  readonly partId?: string | null
  readonly blobId?: string | null
  readonly type?: string | null
  readonly charset?: string | null
  readonly disposition?: string | null
  readonly cid?: string | null
  readonly language?: readonly string[] | null
  readonly location?: string | null
  readonly name?: string | null
  readonly subParts?: readonly PartInput[] | null
  readonly [property: string]: unknown
}

const PART_PROPERTIES = new Set([
  'partId',
  'blobId',
  'size',
  'headers',
  'name',
  'type',
  'charset',
  'disposition',
  'cid',
  'language',
  'location',
  'subParts',
])

function qpEncode(text: string): string {
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    let encoded = ''
    for (const byte of Buffer.from(line)) {
      const c = String.fromCharCode(byte)
      encoded +=
        byte === 0x3d || byte > 0x7e || (byte < 0x20 && byte !== 0x09)
          ? `=${byte.toString(16).toUpperCase().padStart(2, '0')}`
          : c
    }
    encoded = encoded.replace(/[ \t]$/, (c) => `=${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
    const soft: string[] = []
    while (encoded.length > 76) {
      let at = 75
      while (encoded[at - 1] === '=' || encoded[at - 2] === '=') at--
      soft.push(`${encoded.slice(0, at)}=`)
      encoded = encoded.slice(at)
    }
    soft.push(encoded)
    out.push(soft.join(CRLF))
  }
  return out.join(CRLF)
}

const base64Lines = (bytes: Uint8Array) =>
  (
    Buffer.from(bytes)
      .toString('base64')
      .match(/.{1,76}/g) ?? []
  ).join(CRLF)

function paramValue(name: string, value: string): string {
  if (isAscii(value) && /^[\x21-\x7e]+$/.test(value) && !/[()<>@,;:\\"/[\]?=]/.test(value)) return `${name}=${value}`
  if (isAscii(value)) return `${name}="${value.replace(/(["\\])/g, '\\$1')}"`
  return `${name}*=utf-8''${encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

/** Lines of a part; a message/rfc822 body is kept as its bytes. */
interface Built {
  readonly lines: (string | Uint8Array)[]
}

/** Builds the RFC 5322 message for Email/set create (RFC 8621 §4.6). */
export async function composeEmail(
  email: Readonly<Record<string, unknown>>,
  blob: BlobSource,
  opts: { readonly hostname: string; readonly now: () => number },
): Promise<Uint8Array> {
  for (const p of ['id', 'blobId', 'threadId', 'size', 'hasAttachment', 'preview'])
    if (p in email) invalid(p, `${p} is set by the server`)
  const bodyValues = (email.bodyValues ?? {}) as Record<string, { value?: unknown; isTruncated?: unknown }>
  if (!isObject(bodyValues)) invalid('bodyValues', 'must be an object')
  for (const [id, v] of Object.entries(bodyValues))
    if (!isObject(v) || typeof v.value !== 'string' || v.isTruncated === true)
      invalid(`bodyValues/${id}`, 'must be an untruncated EmailBodyValue')
  const usedValues = new Set<string>()

  const leaf = async (part: PartInput, path: string, defaultType: string | null): Promise<Built> => {
    const type = (part.type ?? defaultType ?? 'application/octet-stream').toLowerCase()
    const own = headerLines(part, false).filter((h) => !/^content-/i.test(h.name))
    let body: string | Uint8Array
    let cte: string
    let charset: string | null = null
    if (part.partId !== undefined && part.partId !== null) {
      if (part.blobId) invalid(path, 'partId and blobId are exclusive')
      const value = bodyValues[part.partId]?.value
      if (typeof value !== 'string') invalid(path, `no bodyValue ${part.partId}`)
      if (!type.startsWith('text/')) invalid(path, 'a partId part must be text')
      usedValues.add(part.partId)
      charset = 'utf-8'
      if (isAscii(value) && value.split(/\r?\n/).every((l) => l.length <= 998)) {
        cte = '7bit'
        body = value.replace(/\r?\n/g, CRLF)
      } else {
        cte = 'quoted-printable'
        body = qpEncode(value)
      }
    } else if (part.blobId) {
      const bytes = await blob(part.blobId)
      if (!bytes) throw new SetError('blobNotFound', `blob ${part.blobId} not found`, { notFound: [part.blobId] })
      if (type === 'message/rfc822' || type === 'message/global') {
        cte = bytes.every((b) => b < 0x80) ? '7bit' : '8bit'
        body = bytes
      } else {
        cte = 'base64'
        body = base64Lines(bytes)
      }
      if (type.startsWith('text/')) charset = part.charset ?? null
    } else invalid(path, 'a part needs partId or blobId')
    const params = [type]
    if (charset) params.push(`charset=${charset}`)
    if (part.name && !part.disposition) params.push(paramValue('name', part.name))
    const lines: (string | Uint8Array)[] = [
      fold(`Content-Type: ${params.join('; ')}`),
      `Content-Transfer-Encoding: ${cte}`,
    ]
    if (part.disposition || part.name) {
      const d = [part.disposition ?? 'attachment']
      if (part.name) d.push(paramValue('filename', part.name))
      lines.push(fold(`Content-Disposition: ${d.join('; ')}`))
    }
    if (part.cid) lines.push(`Content-ID: <${part.cid}>`)
    if (part.language?.length) lines.push(`Content-Language: ${part.language.join(', ')}`)
    if (part.location) lines.push(`Content-Location: ${part.location}`)
    for (const h of own) lines.push(fold(`${h.name}:${h.value}`))
    lines.push('', body)
    return { lines }
  }

  const multipart = (subtype: string, parts: readonly Built[], extra: readonly string[] = []): Built => {
    const boundary = `=_${randomBytes(12).toString('hex')}`
    const lines: (string | Uint8Array)[] = [`Content-Type: multipart/${subtype}; boundary="${boundary}"`, ...extra, '']
    for (const p of parts) lines.push(`--${boundary}`, ...p.lines)
    lines.push(`--${boundary}--`, '')
    return { lines }
  }

  const structure = async (part: PartInput, path: string): Promise<Built> => {
    if (!isObject(part)) invalid(path, 'must be an EmailBodyPart')
    const unknown = Object.keys(part).filter((k) => !PART_PROPERTIES.has(k) && !k.startsWith('header:'))
    if (unknown.length) invalid(path, `unknown properties ${unknown.join(', ')}`)
    const type = (part.type ?? '').toLowerCase()
    if (type.startsWith('multipart/') || part.subParts) {
      if (!Array.isArray(part.subParts) || !type.startsWith('multipart/'))
        invalid(path, 'multipart parts need a multipart type and subParts')
      const subs: Built[] = []
      for (const [i, s] of part.subParts.entries()) subs.push(await structure(s, `${path}/subParts/${i}`))
      const extra = headerLines(part, false).map((h) => fold(`${h.name}:${h.value}`))
      return multipart(type.slice('multipart/'.length), subs, extra)
    }
    return leaf(part, path, 'text/plain')
  }

  let body: Built
  if (email.bodyStructure !== undefined && email.bodyStructure !== null) {
    for (const p of ['textBody', 'htmlBody', 'attachments'])
      if (email[p] !== undefined && email[p] !== null) invalid(p, 'not allowed with bodyStructure')
    body = await structure(email.bodyStructure as PartInput, 'bodyStructure')
  } else {
    const list = (name: string) => {
      const v = email[name]
      if (v === undefined || v === null) return []
      if (!Array.isArray(v) || !v.every(isObject)) invalid(name, 'must be a list of EmailBodyPart')
      return v as PartInput[]
    }
    const text = list('textBody')
    const html = list('htmlBody')
    const attachments = list('attachments')
    if (text.length > 1 || (text[0] && (text[0].type ?? 'text/plain') !== 'text/plain'))
      invalid('textBody', 'one text/plain part at most')
    if (html.length > 1 || (html[0] && (html[0].type ?? 'text/html') !== 'text/html'))
      invalid('htmlBody', 'one text/html part at most')
    const textPart = text[0] ? await leaf(text[0], 'textBody/0', 'text/plain') : null
    const htmlPart = html[0] ? await leaf(html[0], 'htmlBody/0', 'text/html') : null
    let main: Built =
      textPart && htmlPart
        ? multipart('alternative', [textPart, htmlPart])
        : (textPart ?? htmlPart ?? { lines: ['Content-Type: text/plain; charset=utf-8', '', ''] })
    const inline: Built[] = []
    const files: Built[] = []
    for (const [i, a] of attachments.entries()) {
      const built = await structure(a, `attachments/${i}`)
      if (htmlPart && a.cid && a.disposition !== 'attachment') inline.push(built)
      else files.push(built)
    }
    if (inline.length) main = multipart('related', [main, ...inline])
    body = files.length ? multipart('mixed', [main, ...files]) : main
  }
  const unused = Object.keys(bodyValues).filter((id) => !usedValues.has(id))
  if (unused.length) invalid('bodyValues', `unreferenced values ${unused.join(', ')}`)

  const headers = headerLines(email, true)
  const names = new Set(headers.map((h) => h.name.toLowerCase()))
  for (const h of headers) if (/^content-/i.test(h.name)) invalid('headers', 'Content-* headers belong on body parts')
  const top: string[] = headers.map((h) => fold(`${h.name}:${h.value}`))
  if (!names.has('date')) top.push(`Date: ${rfc5322Date(new Date(opts.now()).toISOString().replace(/\.\d+Z$/, 'Z'))}`)
  if (!names.has('message-id')) top.push(`Message-ID: <${randomBytes(12).toString('hex')}@${opts.hostname}>`)
  top.push('MIME-Version: 1.0')
  const chunks: Buffer[] = []
  for (const [i, line] of [...top, ...body.lines].entries()) {
    if (i) chunks.push(Buffer.from(CRLF))
    chunks.push(typeof line === 'string' ? Buffer.from(line) : Buffer.from(line))
  }
  return new Uint8Array(Buffer.concat(chunks))
}
