import { type Address, type AnyPluginDefinition, HarakaError, type Recipient } from '@haraka/core'
import type { RecipientMeta } from './smtp/state.ts'

export interface Lane {
  readonly name: string
  /** The plugin that owns it; `core` for the built-in `discard`. */
  readonly owner: string
  readonly consumer: boolean
  readonly exclusive: boolean
}

/** Core's own consumer lane: its recipients are accepted and never delivered (aliases `drop`). */
export const DISCARD_LANE: Lane = { name: 'discard', owner: 'core', consumer: true, exclusive: false }

/** The registered lanes (00 §3.2.7 queue step): built from the loaded plugins' `lane` specs at boot. */
export class Lanes {
  readonly #byName = new Map<string, Lane>([[DISCARD_LANE.name, DISCARD_LANE]])
  readonly #byOwner = new Map<string, Lane>()

  constructor(defs: readonly Pick<AnyPluginDefinition, 'name' | 'lane'>[] = []) {
    for (const def of defs) {
      if (def.lane === undefined || this.#byOwner.has(def.name)) continue
      const name = def.lane.name ?? def.name
      const taken = this.#byName.get(name)
      if (taken !== undefined)
        throw new HarakaError('CONFIG_INVALID', `lane '${name}' of ${def.name} is already owned by ${taken.owner}`)
      const lane = {
        name,
        owner: def.name,
        consumer: def.lane.consumer === true || def.lane.exclusive === true,
        exclusive: def.lane.exclusive === true,
      }
      this.#byName.set(name, lane)
      this.#byOwner.set(def.name, lane)
    }
  }

  get(name: string): Lane | undefined {
    return this.#byName.get(name)
  }

  ownedBy(plugin: string): Lane | undefined {
    return this.#byOwner.get(plugin)
  }
}

/** Recipients that share a lane, a key and (for v3 plugins) a `queue.next_hop` are delivered together. */
export const laneGroup = (r: Pick<Recipient, 'lane' | 'laneKey'> & { readonly nextHop?: string }): string =>
  `${r.lane ?? ''}\0${r.laneKey ?? ''}\0${r.nextHop ?? ''}`

/** One lane's share of a transaction: the recipients the queue step hands on together. */
export interface Share {
  readonly group: string
  /** The recipients' lane name, registered or not (a v3 `queue.wants` value). */
  readonly name: string | undefined
  readonly lane: Lane | undefined
  readonly nextHop: string | undefined
  /** The share's entries of the v3 `rcpt_to` list. */
  readonly rcpts: Address[]
}

/**
 * Groups the accepted recipients by lane, key and v3 next hop. Exclusive lanes come first, then consumers, so an
 * in-session refusal can still refuse the whole message before anything is queued.
 */
export function laneShares(
  rcptTo: readonly Address[],
  meta: (a: Address) => Pick<RecipientMeta, 'lane' | 'laneKey' | 'nextHop'> | undefined,
  lanes: Lanes,
): Share[] {
  const shares = new Map<string, Share>()
  for (const a of rcptTo) {
    const m = meta(a) ?? {}
    const group = laneGroup(m)
    let share = shares.get(group)
    if (share === undefined) {
      share = {
        group,
        name: m.lane,
        lane: m.lane === undefined ? undefined : lanes.get(m.lane),
        nextHop: m.nextHop,
        rcpts: [],
      }
      shares.set(group, share)
    }
    share.rcpts.push(a)
  }
  const rank = (s: Share) => (s.lane?.exclusive ? 0 : s.lane?.consumer ? 1 : 2)
  return [...shares.values()].sort((a, b) => rank(a) - rank(b))
}
