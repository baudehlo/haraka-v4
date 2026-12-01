import { type Cancellable, definePluginFor } from '@haraka/core'
import type { DeliverHooks } from '@haraka/deliver'
import { groupwareParser, type ImipInbound, imipServiceRef } from '@haraka/groupware'
import type { MessageIndex, MimePart } from '@haraka/message-index'
import { type StoreService, storeServiceRef } from '@haraka/store'
import { calAddress } from './itip.ts'
import { itipMessage } from './scheduler.ts'

/** The first `text/calendar` part with a METHOD parameter (RFC 6047 §2.4): the iTIP message of a mail. */
export function calendarPart(part: MimePart): MimePart | null {
  const t = part.contentType
  if (t.type === 'text' && t.subtype === 'calendar' && t.params.method) return part
  for (const c of part.children) {
    const found = calendarPart(c)
    if (found) return found
  }
  return null
}

/**
 * Whether the first Authentication-Results field (the one this server prepended; it removes forged ones with its own
 * authserv-id) says the From domain is authenticated: DMARC pass, or a DKIM pass for that domain (RFC 6047 §5).
 */
export function alignedFrom(header: string, fromDomain: string): boolean {
  const field = /^Authentication-Results:([^\r\n]*(?:\r?\n[ \t][^\r\n]*)*)/im.exec(header)?.[1] ?? ''
  const text = field.replace(/\r?\n[ \t]+/g, ' ')
  if (/\bdmarc=pass\b/i.test(text)) return true
  // each `dkim=pass` pairs with the next `header.d=` in its result (before `;`); one forward scan
  for (const part of text.split(';')) {
    let pass = false
    for (const m of part.matchAll(/\bdkim=pass\b|\bheader\.d=([^\s;]+)/gi)) {
      if (m[1] === undefined) pass = true
      else if (pass) {
        if (m[1].toLowerCase() === fromDomain) return true
        pass = false
      }
    }
  }
  return false
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  for await (const c of stream) chunks.push(c)
  return Buffer.concat(chunks)
}

const decoder = new TextDecoder()

/**
 * iMIP inbound (d0-dav D19): after a mail with an iTIP part is stored for a local recipient, the scheduling service
 * applies it to the recipient's calendars. It never affects the delivery: failures are logged.
 */
export const imipPlugin = definePluginFor<DeliverHooks>()({
  name: 'imip',
  hooks: {
    async delivered_local(ctx, outcome) {
      if (outcome.outcome !== 'stored') return
      const imip = ctx.services.find(imipServiceRef)
      const stores = ctx.services.find(storeServiceRef)
      const { index, item, rcpt } = ctx.delivery
      const part = calendarPart(index.root)
      if (!imip || !stores || !part) return
      try {
        const inbound = await inboundOf(
          outcome.account,
          rcpt.address.address,
          item.mailFrom.address,
          part,
          index,
          stores,
          ctx.signal,
        )
        const result = await imip.receive(
          { ...inbound, stored: { mailbox: outcome.mailbox.id, uid: outcome.uid } },
          ctx.signal,
        )
        const detail = result.outcome === 'ignored' ? `ignored (${result.reason})` : result.outcome
        ctx.log.info(`iMIP ${inbound.message.method} ${inbound.message.uid} from ${inbound.message.from}: ${detail}`)
      } catch (err) {
        ctx.log.warn(`iMIP for ${outcome.account} not applied: ${(err as Error).message}`)
      }
    },
  },
})

async function inboundOf(
  account: ImipInbound['account'],
  recipient: string,
  envelopeFrom: string,
  part: MimePart,
  index: MessageIndex,
  stores: StoreService,
  signal: Cancellable,
): Promise<ImipInbound> {
  const mail = await stores.open(account, signal)
  try {
    const body = await readAll(
      await mail.openPart(
        { blob: index.blob, start: part.body.start, end: part.body.end, decode: true, encoding: part.transferEncoding },
        signal,
      ),
    )
    const header = decoder.decode(
      await readAll(
        await mail.openPart({ blob: index.blob, start: index.header.start, end: index.header.end }, signal),
      ),
    )
    const sender = index.envelope.from?.[0]
    const headerFrom = sender?.mailbox && sender.host ? `${sender.mailbox}@${sender.host}`.toLowerCase() : ''
    const now = Date.now()
    const parsed = groupwareParser.parseItip(body, {
      window: { start: now - 2 * 365 * 86_400_000, end: now + 2 * 365 * 86_400_000 },
    })
    const message = itipMessage(parsed, `mailto:${headerFrom}`)
    // RFC 6047 §5: the iTIP sender must be the authenticated From
    const aligned =
      message.from === calAddress(`mailto:${headerFrom}`) &&
      alignedFrom(header, headerFrom.slice(headerFrom.indexOf('@') + 1))
    return { account, recipient, sender: { envelopeFrom, headerFrom, aligned }, message, stored: null }
  } finally {
    await mail.close()
  }
}
