// biome-ignore-all lint/suspicious/noExplicitAny: v3 transaction notes are untyped
import type { Share } from '../lanes.ts'

/** The v3 note values the RCPT step moved onto recipients as lanes; the other shares of the message no longer see them. */
export interface MappedNotes {
  readonly wants: Set<string>
  readonly nextHops: Set<string>
  discard: boolean
}

export const mappedNotes = (): MappedNotes => ({ wants: new Set(), nextHops: new Set(), discard: false })

/**
 * Shows the queue chain one share's notes, as if the message had only its recipients: `queue.wants` is the share's lane
 * and `queue.next_hop` its own, so v3 queue plugins pick their share by the `queue.wants` arbitration they already use,
 * and the queued item carries what `get_mx` plugins read (qmail-deliverable). A value no recipient took stays: it was
 * written for the whole message. Returns the undo.
 */
export function shareNotes(notes: Record<string, any>, share: Share, mapped: MappedNotes): () => void {
  const hadQueue = Object.hasOwn(notes, 'queue')
  const queue = notes.queue
  const hadDiscard = Object.hasOwn(notes, 'discard')
  const discard = notes.discard
  const own = (typeof queue === 'object' && queue !== null ? queue : {}) as Record<string, unknown>
  const kept = (v: unknown, taken: Set<string>) => (typeof v === 'string' && taken.has(v) ? undefined : v)
  const { wants: _w, next_hop: _n, ...rest } = own
  const wants = share.name ?? kept(own.wants, mapped.wants)
  const nextHop = share.nextHop ?? kept(own.next_hop, mapped.nextHops)
  notes.queue = {
    ...rest,
    ...(wants === undefined ? {} : { wants }),
    ...(nextHop === undefined ? {} : { next_hop: nextHop }),
  }
  if (mapped.discard && share.name !== 'discard') delete notes.discard
  return () => {
    if (hadQueue) notes.queue = queue
    else delete notes.queue
    if (hadDiscard) notes.discard = discard
  }
}
