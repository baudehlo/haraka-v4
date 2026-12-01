import { GroupwareError, type InvalidDataReason } from '../errors.ts'

export const invalid = (reason: InvalidDataReason, message: string): GroupwareError =>
  new GroupwareError('GW_INVALID_DATA', message, { reason })

const CR = 0x0d
const LF = 0x0a
const isWsp = (b: number | undefined) => b === 0x20 || b === 0x09

/**
 * Removes line folds (RFC 5545 §3.1, RFC 6350 §3.2) before decoding, so a fold a client placed inside a multi-octet
 * UTF-8 sequence still decodes. Accepts CRLF, bare LF and bare CR as the line break.
 */
export function unfoldBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length)
  let n = 0
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] as number
    if (b === CR && bytes[i + 1] === LF && isWsp(bytes[i + 2])) {
      i += 2
      continue
    }
    if ((b === LF || b === CR) && isWsp(bytes[i + 1])) {
      i += 1
      continue
    }
    out[n++] = b
  }
  return out.subarray(0, n)
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
const latin1 = new TextDecoder('latin1')

/** UTF-8 (a BOM is dropped); input that is not valid UTF-8 is read as Windows-1252, which some vCard exporters write. */
export function decodeText(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes)
  } catch {
    return latin1.decode(bytes)
  }
}

export interface RawParam {
  /** Lower case. */
  readonly name: string
  /** Unquoted and RFC 6868-decoded; empty for a vCard 2.1-style bare parameter (`TEL;CELL:`). */
  readonly values: readonly string[]
}

export interface ContentLine {
  /** vCard property group, as written. */
  readonly group: string | null
  /** Upper case. */
  readonly name: string
  readonly params: readonly RawParam[]
  readonly value: string
  /** 1-based, after unfolding. */
  readonly line: number
}

/** Logical lines, blank lines dropped. */
export function contentLines(bytes: Uint8Array): ContentLine[] {
  const text = decodeText(unfoldBytes(bytes))
  const out: ContentLine[] = []
  let line = 0
  for (const raw of text.split(/\r\n|\n|\r/)) {
    line++
    if (raw.trim() === '') continue
    out.push(parseContentLine(raw, line))
  }
  return out
}

const NAME = /^(?:([A-Za-z0-9-]+)\.)?([A-Za-z0-9-]+)/
/** Sticky: matched at `lastIndex`, so a line with many parameters is read without copying its rest per parameter. */
const PARAM_NAME = /[A-Za-z0-9-]+/y

/** RFC 6868: ^n newline, ^' DQUOTE, ^^ caret; any other ^ stays. */
export const decodeCaret = (s: string): string =>
  s.includes('^') ? s.replace(/\^([n'^])/g, (_, c: string) => (c === 'n' ? '\n' : c === "'" ? '"' : '^')) : s

export const encodeCaret = (s: string): string =>
  s.replace(/[\^\n"]/g, (c) => (c === '^' ? '^^' : c === '\n' ? '^n' : "^'"))

// RFC 5545 §3.1 CONTROL and RFC 6350 §3.3 VALUE-CHAR: every control character but HTAB is outside both grammars
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL = /[\x00-\x08\x0a-\x1f\x7f]/

export function parseContentLine(raw: string, line: number): ContentLine {
  if (CONTROL.test(raw)) throw invalid('syntax', `line ${line}: control character`)
  const m = NAME.exec(raw)
  if (!m) throw invalid('syntax', `line ${line}: no property name`)
  const group = m[1] ?? null
  const name = (m[2] as string).toUpperCase()
  const params: RawParam[] = []
  let i = m[0].length
  while (raw[i] === ';') {
    i++
    PARAM_NAME.lastIndex = i
    const pm = PARAM_NAME.exec(raw)
    if (!pm) throw invalid('syntax', `line ${line}: bad parameter in ${name}`)
    const pname = pm[0].toLowerCase()
    i += pm[0].length
    if (raw[i] !== '=') {
      params.push({ name: pname, values: [] })
      continue
    }
    i++
    const values: string[] = []
    for (;;) {
      if (raw[i] === '"') {
        const end = raw.indexOf('"', i + 1)
        if (end < 0) throw invalid('syntax', `line ${line}: unterminated quote in ${name}`)
        values.push(decodeCaret(raw.slice(i + 1, end)))
        i = end + 1
      } else {
        let j = i
        while (j < raw.length && !';:,"'.includes(raw[j] as string)) j++
        values.push(decodeCaret(raw.slice(i, j)))
        i = j
      }
      if (raw[i] !== ',') break
      i++
    }
    params.push({ name: pname, values })
  }
  if (raw[i] !== ':') throw invalid('syntax', `line ${line}: expected ':' in ${name}`)
  return { group, name, params, value: raw.slice(i + 1), line }
}

const NEEDS_QUOTES = /[:;,]/

/** One parameter value: caret-encoded, quoted when it holds `:`, `;` or `,` (RFC 5545 §3.2, RFC 6868). */
export const formatParamValue = (v: string): string => {
  const enc = encodeCaret(v)
  return NEEDS_QUOTES.test(enc) ? `"${enc}"` : enc
}

const encoder = new TextEncoder()

/**
 * Folds at 75 octets without splitting a UTF-8 sequence; every line ends in CRLF. Every content line is written
 * through here, so a line break or control character that escaped encoding (a URI, a parameter, an unknown value)
 * is refused: it would start a property of its own.
 */
export function foldLine(line: string): string {
  if (CONTROL.test(line)) throw invalid('syntax', 'control character in a content line')
  const bytes = encoder.encode(line)
  if (bytes.length <= 75) return `${line}\r\n`
  const parts: string[] = []
  let start = 0
  let limit = 75
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length)
    while (end < bytes.length && ((bytes[end] as number) & 0xc0) === 0x80) end--
    parts.push(utf8.decode(bytes.subarray(start, end)))
    start = end
    limit = 74
  }
  return `${parts.join('\r\n ')}\r\n`
}
