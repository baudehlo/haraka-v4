// biome-ignore-all lint/suspicious/noExplicitAny: v3 transaction notes are untyped
import type { Share } from '../lanes.ts'

/**
 * The v3 note values the RCPT step moved onto recipients; the other shares of the message no longer see them. `relay`
 * is set once a recipient's chain turned relaying on (relay `dest_domains`), with the transaction's value before.
 */
export interface MappedNotes {
  readonly wants: Set<string>
  readonly nextHops: Set<string>
  discard: boolean
  relay: { readonly before: unknown } | null
}

export const mappedNotes = (): MappedNotes => ({ wants: new Set(), nextHops: new Set(), discard: false, relay: null })

/** What one recipient's `rcpt` chain wrote to the per-message slots v3 plugins route with. */
export interface V3Route {
  readonly wants?: string
  readonly nextHop?: string
  readonly discard: boolean
  /** The chain turned the transaction's relaying on. */
  readonly relay: boolean
}

/** Watches `obj[key]` through an accessor: reads see the value, a write is noted. The stop restores a data property. */
function watchKey(obj: Record<string, any>, key: string): () => { value: unknown; written: boolean } {
  const had = Object.hasOwn(obj, key)
  let value = obj[key]
  let written = false
  const get = () => value
  Object.defineProperty(obj, key, {
    configurable: true,
    enumerable: true,
    get,
    set: (v: unknown) => {
      value = v
      written = true
    },
  })
  return () => {
    if (Object.getOwnPropertyDescriptor(obj, key)?.get !== get) return { value: obj[key], written: true }
    delete obj[key]
    if (had || written) obj[key] = value
    return { value, written }
  }
}

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined)

/**
 * Watches one recipient's `rcpt` chain for the v3 routing notes (`queue.wants`, `queue.next_hop`, `discard`) and a
 * relaying flip. v3 keeps one slot per message and its plugins write it while they accept a recipient, so a value
 * written during the chain is that recipient's. Reads see the real values throughout. A relaying flip by an earlier
 * recipient is undone while the chain runs: relay `dest_domains` meant one recipient, and recipient order must not
 * decide whether a later local mailbox is checked. Returns the stop, which gives what the chain wrote.
 */
export function watchRcptRoute(legacy: Record<string, any>, mapped: MappedNotes): () => V3Route {
  const notes = legacy.notes as Record<string, any>
  const state = legacy.state as Record<string, unknown>
  if (mapped.relay !== null) state.relaying = mapped.relay.before
  const before = state.relaying
  const stopDiscard = watchKey(notes, 'discard')
  const stopQueue = watchKey(notes, 'queue')
  const queue = notes.queue
  const inner =
    typeof queue === 'object' && queue !== null ? [watchKey(queue, 'wants'), watchKey(queue, 'next_hop')] : null
  return () => {
    const [wants, nextHop] = inner?.map((stop) => stop()) ?? []
    const q = stopQueue()
    const d = stopDiscard()
    const replaced = q.written ? ((q.value ?? {}) as Record<string, unknown>) : null
    const relay = state.relaying === true && before !== true
    if (relay) mapped.relay ??= { before }
    if (mapped.relay !== null) state.relaying = true
    const written = (key: string, w: { value: unknown; written: boolean } | undefined) =>
      str(replaced ? replaced[key] : w?.written ? w.value : undefined)
    const w = written('wants', wants)
    const hop = written('next_hop', nextHop)
    return {
      ...(w && { wants: w }),
      ...(hop && { nextHop: hop }),
      discard: d.written && Boolean(d.value),
      relay,
    }
  }
}

/**
 * Shows the queue chain one share's notes and relaying, as if the message had only its recipients: `queue.wants` is
 * the share's lane and `queue.next_hop` its own, so v3 queue plugins pick their share by the `queue.wants` arbitration they already use,
 * and the queued item carries what `get_mx` plugins read (qmail-deliverable). A value no recipient took stays: it was
 * written for the whole message. Returns the undo.
 */
export function shareView(legacy: Record<string, any>, share: Share, mapped: MappedNotes): () => void {
  const notes = legacy.notes as Record<string, any>
  const state = legacy.state as Record<string, unknown>
  const relaying = state.relaying
  if (mapped.relay !== null) state.relaying = share.relay ? true : mapped.relay.before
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
  if (mapped.discard) delete notes.discard
  return () => {
    state.relaying = relaying
    if (hadQueue) notes.queue = queue
    else delete notes.queue
    if (hadDiscard) notes.discard = discard
  }
}
