import type { Address, EsmtpParams, HeaderEditor, Logger, MessageBody, TransactionCtx } from '@haraka/core'
import { Address as EmailAddress } from '@haraka/email-address'
import { Action, type Negotiated, type Packet, Protocol, ProtocolError, Response, splitCstrings } from './protocol.ts'

/**
 * A body whose bytes after the header block can be replaced. `MessageBody` has no such method yet
 * (docs/x-milter/requests.md); until the server's body offers it, a milter's SMFIR_REPLBODY counts as a failure.
 */
interface ReplaceableBody extends MessageBody {
  replaceBody(bytes: Uint8Array): void
}

const NEEDS: Readonly<Record<string, number>> = {
  [Response.addHeader]: Action.addHeaders,
  [Response.insertHeader]: Action.addHeaders,
  [Response.changeHeader]: Action.changeHeaders,
  [Response.addRcpt]: Action.addRcpt,
  [Response.addRcptPar]: Action.addRcptPar,
  [Response.delRcpt]: Action.delRcpt,
  [Response.changeFrom]: Action.changeFrom,
  [Response.replaceBody]: Action.changeBody,
  [Response.quarantine]: Action.quarantine,
}

/** RFC 5322 §2.2.3 unfolding, as `HeaderEditor.remove` compares values. */
const unfold = (raw: string): string =>
  raw
    .replace(/\r?\n(?=[ \t])/g, '')
    .replace(/^[ \t]+/, '')
    .replace(/[ \t]+$/, '')

const address = (raw: string): Address => {
  const bare = raw.trim().replace(/^<(.*)>$/, '$1')
  return new EmailAddress(`<${bare}>`) as unknown as Address
}

function esmtpParams(text: string | undefined): EsmtpParams {
  const out: Record<string, string | true> = {}
  for (const word of (text ?? '').split(/\s+/).filter(Boolean)) {
    const eq = word.indexOf('=')
    if (eq < 0) out[word.toUpperCase()] = true
    else out[word.slice(0, eq).toUpperCase()] = word.slice(eq + 1)
  }
  return out
}

/**
 * smfi_chgheader: the `index`th (1-based; 0 means 1) field named `name` gets `value`, or is deleted when `value` is
 * empty; a missing field is added. `HeaderEditor` edits by name and value, so a changed field moves to the end of
 * the block, and fields with the same name and value as the deleted one are re-added at the end.
 */
function changeHeader(headers: HeaderEditor, index: number, name: string, value: string): void {
  const lower = name.toLowerCase()
  const same = headers.fields().filter((f) => f.name.toLowerCase() === lower)
  const target = same[Math.max(index, 1) - 1]
  if (target === undefined) {
    if (value !== '') headers.add(name, value)
    return
  }
  const old = unfold(target.raw)
  const twins = same.filter((f) => unfold(f.raw) === old).length
  headers.remove(name, old)
  for (let i = 1; i < twins; i++) headers.add(target.name, old)
  if (value !== '') headers.add(target.name, value)
}

/** A header block that can insert at a position; `HeaderEditor` gains `insert` with docs/x-milter/requests.md. */
interface PositionalHeaders extends HeaderEditor {
  insert(index: number, name: string, value: string): void
}

/**
 * smfi_insheader: position 0 is the top of the block and a position past the end appends. Until the server's header
 * block can insert in the middle, other positions append.
 */
function insertHeader(headers: HeaderEditor, index: number, name: string, value: string, log: Logger) {
  if (index === 0) return headers.prepend(name, value)
  if (index >= headers.fields().length) return headers.add(name, value)
  const positional = headers as PositionalHeaders
  if (typeof positional.insert === 'function') return positional.insert(index, name, value)
  log.debug(`milter insheader at ${index}: appended`)
  headers.add(name, value)
}

/**
 * Applies a milter's end-of-message modifications in the order sent (Postfix applies them in order too). Returns
 * the quarantine reason when the milter asked for one. A modification the milter did not negotiate, or a malformed
 * one, is a protocol error.
 */
export async function applyModifications(
  ctx: TransactionCtx<unknown, MessageBody>,
  mods: readonly Packet[],
  negotiated: Negotiated,
  log: Logger,
): Promise<string | null> {
  const txn = ctx.txn
  const headers = ctx.headers
  const lead = (negotiated.protocol & Protocol.headerLeadingSpace) !== 0
  const value = (v = '') => (lead ? v.replace(/^ /, '') : v)
  let quarantine: string | null = null
  const body: Buffer[] = []
  for (const m of mods) {
    if (((NEEDS[m.code] as number) & negotiated.actions) === 0)
      throw new ProtocolError(`modification '${m.code}' was not negotiated`)
    const indexed = m.code === Response.changeHeader || m.code === Response.insertHeader
    if (indexed && m.data.length < 4) throw new ProtocolError(`short '${m.code}' modification`)
    const strings = splitCstrings(indexed ? m.data.subarray(4) : m.data)
    const [first = '', second] = strings
    switch (m.code) {
      case Response.addHeader:
        headers.add(first, value(second))
        break
      case Response.insertHeader:
        insertHeader(headers, m.data.readUInt32BE(0), first, value(second), log)
        break
      case Response.changeHeader:
        changeHeader(headers, m.data.readUInt32BE(0), first, value(second))
        break
      case Response.addRcpt:
      case Response.addRcptPar:
        txn.envelope.addRecipient(address(first), esmtpParams(second))
        break
      case Response.delRcpt: {
        const gone = address(first).address.toLowerCase()
        const i = txn.rcpts.findIndex((r) => r.address.address.toLowerCase() === gone)
        if (i >= 0) txn.envelope.removeRecipient(i)
        else log.info(`milter delrcpt ${first}: not a recipient`)
        break
      }
      case Response.changeFrom:
        txn.envelope.setMailFrom(address(first), second === undefined ? undefined : esmtpParams(second))
        break
      case Response.replaceBody:
        body.push(Buffer.from(m.data))
        break
      default:
        quarantine = first || 'quarantined'
    }
  }
  if (body.length) {
    const target = txn.body as ReplaceableBody
    if (typeof target.replaceBody !== 'function') throw new Error('this server cannot replace a message body')
    target.replaceBody(Buffer.concat(body))
  }
  return quarantine
}
