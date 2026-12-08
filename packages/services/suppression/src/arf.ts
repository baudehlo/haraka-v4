/**
 * RFC 5965 Abuse Reporting Format: a `multipart/report; report-type=feedback-report` with a human-readable part, a
 * `message/feedback-report` part of fields, and the reported message (`message/rfc822`) or its header
 * (`text/rfc822-headers`). Written from the RFC; the feedback types are RFC 5965 §7.3 plus RFC 6591 `auth-failure`.
 */

export interface ArfReport {
  /** Lower-cased: `abuse`, `fraud`, `virus`, `other`, `not-spam`, `auth-failure`, or a newer type. */
  readonly feedbackType: string
  readonly userAgent: string | null
  readonly arrivalDate: string | null
  readonly reportingMta: string | null
  readonly sourceIp: string | null
  readonly originalMailFrom: string | null
  /**
   * Who complained: `Original-Rcpt-To` and `Removal-Recipient` fields, else the reported message's `To` when it names
   * one address. Empty when the reporter redacted them (some do).
   */
  readonly recipients: readonly string[]
  /** The reported message's `Message-ID`, without angle brackets. */
  readonly messageId: string | null
  /** The transaction id in this server's `Received` field of the reported message (`by <me> (Haraka) ... id <txn>`). */
  readonly txn: string | null
}

/** Nesting followed to find the report: a report forwarded inside another message is found too. */
const MAX_DEPTH = 4
const MAX_PARTS = 50

interface Part {
  readonly headers: ReadonlyMap<string, readonly string[]>
  readonly body: string
}

const first = (p: Part, name: string) => p.headers.get(name)?.[0] ?? null

/** RFC 5322 §2.2.3 unfolding; field names lower-cased; the header ends at the first empty line. */
export function parsePart(text: string): Part {
  const end = /\r?\n\r?\n/.exec(text)
  const head = end === null ? text : text.slice(0, end.index)
  const body = end === null ? '' : text.slice(end.index + end[0].length)
  const headers = new Map<string, string[]>()
  for (const line of head.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const name = line.slice(0, colon).trim().toLowerCase()
    headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim()])
  }
  return { headers, body }
}

/** `type/subtype` lower-cased and the parameters (names lower-cased, quotes removed). */
function contentType(p: Part): { type: string; params: Map<string, string> } {
  const raw = first(p, 'content-type') ?? 'text/plain'
  const [type = '', ...rest] = raw.split(';')
  const params = new Map<string, string>()
  for (const m of rest.join(';').matchAll(/([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/g))
    params.set((m[1] as string).toLowerCase(), m[2] ?? (m[3] as string))
  return { type: type.trim().toLowerCase(), params }
}

const decodeQp = (s: string) =>
  Buffer.from(
    s
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(Number.parseInt(h, 16))),
    'latin1',
  ).toString('utf8')

function decoded(p: Part): string {
  const cte = (first(p, 'content-transfer-encoding') ?? '').toLowerCase()
  if (cte === 'base64') return Buffer.from(p.body.replace(/\s+/g, ''), 'base64').toString('utf8')
  if (cte === 'quoted-printable') return decodeQp(p.body)
  return p.body
}

function children(p: Part, boundary: string): Part[] {
  const delimiter = `--${boundary}`
  const out: Part[] = []
  const sections = p.body.split(new RegExp(`\\r?\\n?${delimiter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  // sections[0] is the preamble; a section starting with `--` is the close delimiter's epilogue
  for (const s of sections.slice(1, MAX_PARTS + 1)) {
    if (s.startsWith('--')) break
    out.push(parsePart(s.replace(/^[ \t]*\r?\n/, '')))
  }
  return out
}

/** The `multipart/report; report-type=feedback-report` part in `p`, looking through multiparts and attached messages. */
function findReport(p: Part, depth: number): Part[] | null {
  if (depth > MAX_DEPTH) return null
  const ct = contentType(p)
  const boundary = ct.params.get('boundary')
  if (ct.type.startsWith('multipart/') && boundary !== undefined) {
    const parts = children(p, boundary)
    if (ct.type === 'multipart/report' && ct.params.get('report-type')?.toLowerCase() === 'feedback-report')
      return parts
    for (const c of parts) {
      const found = findReport(c, depth + 1)
      if (found) return found
    }
    return null
  }
  if (ct.type === 'message/rfc822') return findReport(parsePart(decoded(p)), depth + 1)
  return null
}

/** An addr-spec from `<a@b>`, `rfc822; a@b` or a bare `a@b`; null without one. */
export function addrSpec(value: string): string | null {
  const v = value.replace(/^\s*rfc822\s*;/i, '').trim()
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(v) ?? /^([^<>\s,;]+@[^<>\s,;]+)$/.exec(v)
  return m ? (m[1] as string) : null
}

/** The one address a `To` field names; null for none, several, or a group. */
function onlyAddress(field: string | null): string | null {
  if (field === null) return null
  const unquoted = field.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\([^()]*\)/g, '')
  const found = new Set<string>()
  for (const m of unquoted.matchAll(/<([^<>\s]+@[^<>\s]+)>|([^\s<>,;:"]+@[^\s<>,;:"]+)/g))
    found.add((m[1] ?? (m[2] as string)).toLowerCase())
  return found.size === 1 ? ([...found][0] as string) : null
}

const TXN = /\(Haraka\) with \S+ id ([0-9A-Fa-f-]{36}\.\d+)/

/** The topmost `Received` field `me` added, and the transaction id in it. */
function ourTxn(original: Part, me: string | null): string | null {
  for (const field of original.headers.get('received') ?? []) {
    const by = /\bby\s+(\S+)/i.exec(field)?.[1]?.toLowerCase()
    const id = TXN.exec(field)?.[1]
    if (id !== undefined && (me === null || by === me.toLowerCase())) return id
  }
  return null
}

/** The report in a message (raw RFC 5322 text); null when it holds no RFC 5965 report with a `Feedback-Type`. */
export function parseArf(message: string, me: string | null = null): ArfReport | null {
  const parts = findReport(parsePart(message), 0)
  if (parts === null) return null
  const fieldsPart = parts.find((p) => contentType(p).type === 'message/feedback-report')
  if (fieldsPart === undefined) return null
  // the fields are header-shaped and sit in the part's body
  const fields = parsePart(`${decoded(fieldsPart).replace(/^\s+/, '')}\r\n\r\n`)
  const feedbackType = first(fields, 'feedback-type')?.toLowerCase()
  if (!feedbackType) return null
  const originalPart = parts.find((p) => ['message/rfc822', 'text/rfc822-headers'].includes(contentType(p).type))
  const original = originalPart === undefined ? null : parsePart(decoded(originalPart))
  const named = [...(fields.headers.get('original-rcpt-to') ?? []), ...(fields.headers.get('removal-recipient') ?? [])]
    .map(addrSpec)
    .filter((a) => a !== null)
    .map((a) => a.toLowerCase())
  const to = original === null ? null : onlyAddress(first(original, 'to'))
  const recipients = named.length > 0 ? [...new Set(named)] : to === null ? [] : [to]
  const mailFrom = first(fields, 'original-mail-from')
  const messageId = original === null ? null : first(original, 'message-id')
  return {
    feedbackType,
    userAgent: first(fields, 'user-agent'),
    arrivalDate: first(fields, 'arrival-date') ?? first(fields, 'received-date'),
    reportingMta: first(fields, 'reporting-mta'),
    sourceIp: first(fields, 'source-ip'),
    originalMailFrom: mailFrom === null ? null : (addrSpec(mailFrom) ?? (/<>/.test(mailFrom) ? '' : null)),
    recipients,
    messageId: messageId?.replace(/^\s*<|>\s*$/g, '') || null,
    txn: original === null ? null : ourTxn(original, me),
  }
}
