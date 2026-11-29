import type { Cancellable, Uid } from '@haraka/core'
import { type AccountStore, type MessageMeta, type MetaField, sectionRange, StoreError } from '@haraka/store'
import type { FetchItem, Section } from '../ast.ts'
import type { FetchResponseItem } from '../responses.ts'

/** Sections at most this big are read into memory; bigger ones stream from the blob store. */
export const INLINE_SECTION = 64 * 1024

export interface FetchOptions {
  readonly uid: boolean
  /** CONDSTORE is enabled or CHANGEDSINCE was given: MODSEQ goes into every response (RFC 7162 §3.1.4). */
  readonly modseq: boolean
}

type BodyItem = Extract<FetchItem, { item: 'BODY[]' | 'BINARY[]' | 'BINARY.SIZE' }>

const bodyItem = (i: FetchItem): i is BodyItem => i.item === 'BODY[]' || i.item === 'BINARY[]' || i.item === 'BINARY.SIZE'

/** The metadata fields a FETCH needs. */
export function fetchFields(items: readonly FetchItem[], opts: FetchOptions): MetaField[] {
  const fields = new Set<MetaField>()
  if (opts.modseq) fields.add('modseq')
  for (const i of items) {
    switch (i.item) {
      case 'FLAGS':
        fields.add('flags')
        break
      case 'INTERNALDATE':
        fields.add('internalDate')
        break
      case 'SAVEDATE':
        fields.add('saveDate')
        break
      case 'RFC822.SIZE':
        fields.add('size')
        break
      case 'ENVELOPE':
        fields.add('envelope')
        break
      case 'BODY':
      case 'BODYSTRUCTURE':
        fields.add('bodyStructure')
        break
      case 'MODSEQ':
        fields.add('modseq')
        break
      case 'EMAILID':
      case 'THREADID':
        fields.add('ids')
        break
      case 'PREVIEW':
        fields.add('preview')
        break
      case 'UID':
        break
      default:
        fields.add('index')
        fields.add('blob')
    }
  }
  return [...fields]
}

/** Whether a FETCH sets `\Seen` (RFC 9051 §6.4.5: BODY[] without .PEEK, RFC822, RFC822.TEXT, BINARY[]). */
export function setsSeen(items: readonly FetchItem[]): boolean {
  return items.some(
    (i) => i.item === 'RFC822' || i.item === 'RFC822.TEXT' || ((i.item === 'BODY[]' || i.item === 'BINARY[]') && !i.peek),
  )
}

/** IMAP section spec for the store: part numbers plus HEADER, TEXT or MIME. */
function sectionSpec(s: Section): string {
  const text = s.text === 'HEADER.FIELDS' || s.text === 'HEADER.FIELDS.NOT' ? 'HEADER' : s.text
  return [...s.part, ...(text ? [text] : [])].join('.')
}

export async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const chunk of stream) parts.push(chunk)
  return parts.length === 1 ? (parts[0] as Uint8Array) : Buffer.concat(parts)
}

/** RFC 9051 HEADER.FIELDS (NOT): the matching (or other) fields in their order, then the blank line. */
export function filterHeader(header: Uint8Array, names: readonly string[], not: boolean): Uint8Array {
  const wanted = new Set(names.map((n) => n.toLowerCase()))
  const text = Buffer.from(header).toString('latin1')
  const out: string[] = []
  let keep = false
  for (const line of text.split(/(?<=\n)/)) {
    if (line === '\r\n' || line === '\n') break
    if (line[0] !== ' ' && line[0] !== '\t') {
      const colon = line.indexOf(':')
      const name = (colon < 0 ? line : line.slice(0, colon)).trim().toLowerCase()
      keep = colon > 0 && wanted.has(name) !== not
    }
    if (keep) out.push(line.endsWith('\n') ? line : `${line}\r\n`)
  }
  out.push('\r\n')
  return Buffer.from(out.join(''), 'latin1')
}

function clip(size: number, partial: { offset: number; length: number } | undefined): [number, number] {
  if (!partial) return [0, size]
  const start = Math.min(size, partial.offset)
  return [start, Math.min(size, start + partial.length)]
}

/** One BODY[]/BINARY[]/BINARY.SIZE item of one message. */
async function body(
  store: AccountStore,
  meta: MessageMeta,
  item: BodyItem | { item: 'RFC822' | 'RFC822.HEADER' | 'RFC822.TEXT' },
  signal: Cancellable,
): Promise<FetchResponseItem> {
  const index = meta.index
  const blob = meta.blob
  if (!index || !blob) throw new StoreError('STORE_NO_MESSAGE', `message ${meta.uid} has no index`)
  const section: Section =
    item.item === 'RFC822'
      ? { part: [] }
      : item.item === 'RFC822.HEADER'
        ? { part: [], text: 'HEADER' }
        : item.item === 'RFC822.TEXT'
          ? { part: [], text: 'TEXT' }
          : (item as BodyItem).section
  let range: { start: number; end: number; encoding?: string }
  try {
    range = sectionRange(index, sectionSpec(section))
  } catch (err) {
    if (!(err instanceof StoreError)) throw err
    range = { start: 0, end: 0 }
  }
  const partial = 'partial' in item ? item.partial : undefined
  const named = item.item === 'RFC822' || item.item === 'RFC822.HEADER' || item.item === 'RFC822.TEXT'
  const respSection = named ? null : section
  if (item.item === 'BINARY[]' || item.item === 'BINARY.SIZE') {
    const decoded =
      range.end > range.start
        ? await readAll(
            await store.openPart(
              { blob, start: range.start, end: range.end, decode: true, encoding: range.encoding ?? '7bit' },
              signal,
            ),
          )
        : new Uint8Array(0)
    if (item.item === 'BINARY.SIZE') return { item: 'BINARY.SIZE', section, size: decoded.length }
    const [from, to] = clip(decoded.length, partial)
    return { item: 'BINARY[]', section, origin: partial ? from : null, size: to - from, data: decoded.subarray(from, to) }
  }
  const out = named ? (item.item as 'RFC822' | 'RFC822.HEADER' | 'RFC822.TEXT') : 'BODY[]'
  if (section.fields) {
    const header = await readAll(await store.openPart({ blob, start: range.start, end: range.end }, signal))
    const data = filterHeader(header, section.fields, section.text === 'HEADER.FIELDS.NOT')
    const [from, to] = clip(data.length, partial)
    return { item: 'BODY[]', section, origin: partial ? from : null, size: to - from, data: data.subarray(from, to) }
  }
  const [from, to] = clip(range.end - range.start, partial)
  const size = to - from
  if (size === 0) return { item: out, section: respSection, origin: partial ? from : null, size: 0, data: new Uint8Array(0) }
  const stream = await store.openPart({ blob, start: range.start + from, end: range.start + to }, signal)
  const data = size <= INLINE_SECTION ? await readAll(stream) : stream
  return { item: out, section: respSection, origin: partial ? from : null, size, data }
}

/**
 * The FETCH data items of one message in the order asked, UID first for UID FETCH, MODSEQ when CONDSTORE applies,
 * and FLAGS when this FETCH set `\Seen` without asking for them (RFC 9051 §6.4.5).
 */
export async function fetchResponse(
  store: AccountStore,
  meta: MessageMeta,
  items: readonly FetchItem[],
  opts: FetchOptions & { readonly addFlags: boolean; readonly flags: (meta: MessageMeta) => readonly string[] },
  signal: Cancellable,
): Promise<FetchResponseItem[]> {
  const out: FetchResponseItem[] = []
  const uid: Uid = meta.uid
  if (opts.uid || items.some((i) => i.item === 'UID')) out.push({ item: 'UID', uid })
  for (const i of items) {
    switch (i.item) {
      case 'UID':
        break
      case 'FLAGS':
        out.push({ item: 'FLAGS', flags: opts.flags(meta) })
        break
      case 'INTERNALDATE':
        out.push({ item: 'INTERNALDATE', date: meta.internalDate as number })
        break
      case 'SAVEDATE':
        out.push({ item: 'SAVEDATE', date: meta.saveDate ?? null })
        break
      case 'RFC822.SIZE':
        out.push({ item: 'RFC822.SIZE', size: meta.size as number })
        break
      case 'ENVELOPE':
        out.push({ item: 'ENVELOPE', envelope: meta.envelope as NonNullable<MessageMeta['envelope']> })
        break
      case 'BODY':
      case 'BODYSTRUCTURE':
        out.push({ item: i.item, body: meta.bodyStructure as NonNullable<MessageMeta['bodyStructure']> })
        break
      case 'MODSEQ':
        break
      case 'EMAILID':
        out.push({ item: 'EMAILID', id: meta.emailId ?? null })
        break
      case 'THREADID':
        out.push({ item: 'THREADID', id: meta.threadId ?? null })
        break
      case 'PREVIEW':
        out.push({ item: 'PREVIEW', text: meta.preview ?? null })
        break
      default:
        out.push(await body(store, meta, bodyItem(i) ? i : (i as { item: 'RFC822' }), signal))
    }
  }
  if (opts.addFlags && !items.some((i) => i.item === 'FLAGS')) out.push({ item: 'FLAGS', flags: opts.flags(meta) })
  if ((opts.modseq || items.some((i) => i.item === 'MODSEQ')) && meta.modseq !== undefined)
    out.push({ item: 'MODSEQ', modseq: meta.modseq })
  return out
}
