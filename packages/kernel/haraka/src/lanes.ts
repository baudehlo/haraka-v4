import { type Address, type AnyPluginDefinition, HarakaError, type KernelPlugin } from '@haraka/core'
import { type DeliveryAttempt, routedByDns } from '@haraka/queue'

/**
 * `delivery`: queued for outbound, routed by its owner's `get_mx`. `exclusive`: its owner delivers the message in the
 * session. `discard` and `outbound` are core's.
 */
export type LaneKind = 'delivery' | 'exclusive' | 'discard' | 'outbound'

export interface Lane {
  /** The owning plugin's name. */
  readonly name: string
  readonly kind: LaneKind
  /** null for core's lanes. */
  readonly owner: string | null
}

const CORE_LANES: readonly Lane[] = [
  { name: 'discard', kind: 'discard', owner: null },
  { name: 'outbound', kind: 'outbound', owner: null },
]

/** The registered lanes (haraka/Haraka#3709, docs/reference/routing-lanes.md): core's, and one per plugin with a `lane` spec. */
export class Lanes {
  readonly #byName = new Map<string, Lane>(CORE_LANES.map((l) => [l.name, l]))

  constructor(defs: readonly Pick<AnyPluginDefinition, 'name' | 'lane'>[] = []) {
    for (const def of defs) {
      if (def.lane === undefined) continue
      const taken = this.#byName.get(def.name)
      if (taken?.owner === def.name) continue
      if (taken !== undefined) throw new HarakaError('CONFIG_INVALID', `plugin ${def.name} names a lane of core`)
      this.#byName.set(def.name, {
        name: def.name,
        kind: def.lane.exclusive ? 'exclusive' : 'delivery',
        owner: def.name,
      })
    }
  }

  get(name: string): Lane | undefined {
    return this.#byName.get(name)
  }

  owns(plugin: string): boolean {
    return this.#byName.get(plugin)?.owner === plugin
  }
}

/** The lane a recipient's Address carries, as v3 core tags it (`rcpt.lane`, `rcpt.lane_key`). */
export interface Laned {
  lane?: string
  lane_key?: string
}

/**
 * Tags a recipient with the lane of the plugin that accepted it: the lane the accept names, else the plugin's own.
 * Only the accepting plugin's answer counts, so a lane another plugin left on the Address is cleared. Returns why the
 * named lane can't be used, for a 450.
 */
export function assignLane(
  lanes: Lanes,
  rcpt: Address,
  acceptedBy: string | undefined,
  accept: { readonly lane?: string; readonly key?: string },
  warn: (msg: string) => void,
): string | undefined {
  const tagged = rcpt as Address & Laned
  delete tagged.lane
  delete tagged.lane_key
  if (acceptedBy === undefined) return
  const name = accept.lane ?? (lanes.owns(acceptedBy) ? acceptedBy : undefined)
  if (name === undefined) {
    if (accept.key !== undefined) warn(`${acceptedBy}: ignored key for ${rcpt.format()}: name a lane, or register one`)
    return
  }
  if (lanes.get(name) === undefined) return `lane ${name} is not available`
  tagged.lane = name
  if (accept.key !== undefined) tagged.lane_key = accept.key
}

const laneOf = (a: Address) => (a as Address & Laned).lane

/** One share of a message at the queue step: the recipients handed on together. */
export type Share =
  | { readonly kind: 'discard' | 'outbound' | 'inbound' | 'relay'; readonly rcpts: readonly Address[] }
  | { readonly kind: 'exclusive'; readonly lane: string; readonly rcpts: readonly Address[] }

/**
 * Splits a message's recipients into shares, in the order they are handled; undefined when no recipient has a lane,
 * so the message is queued as before lanes. SMTP gives a message one final reply, so an exclusive lane delivers in
 * the session only as the message's only lane; sharing one, it is queued like a delivery lane. Outbound goes first:
 * if its queue write fails, nothing is taken yet and the client can retry.
 */
export function laneShares(rcptTo: readonly Address[], lanes: Lanes, relaying: boolean): Share[] | undefined {
  if (!rcptTo.some(laneOf)) return
  const kept = rcptTo.filter((a) => laneOf(a) !== 'discard')
  const shares: Share[] = [{ kind: 'discard', rcpts: rcptTo.filter((a) => laneOf(a) === 'discard') }]
  const named = new Set(kept.map(laneOf).filter((l) => l !== undefined))
  const [only] = named
  if (named.size === 1 && only !== undefined && lanes.get(only)?.kind === 'exclusive') {
    shares.push({ kind: 'exclusive', lane: only, rcpts: kept })
    return shares
  }
  shares.push({ kind: 'outbound', rcpts: kept.filter(laneOf) })
  shares.push({ kind: relaying ? 'relay' : 'inbound', rcpts: kept.filter((a) => !laneOf(a)) })
  return shares
}

/** Outbound groups recipients by lane, key and domain, so a queue item holds one lane. */
export const deliveryGroups = (rcpts: readonly Address[]): Address[][] => {
  const groups = new Map<string, Address[]>()
  for (const a of rcpts) {
    const t = a as Address & Laned
    const key = JSON.stringify([t.lane ?? null, t.lane_key ?? null, String(a.host).toLowerCase()])
    groups.set(key, [...(groups.get(key) ?? []), a])
  }
  return [...groups.values()]
}

/** What the queue step is handing on, per transaction: owners' queue hooks run only for their own exclusive share. */
const exclusiveShare = new WeakMap<object, string>()

export function withExclusiveShare<T>(txn: object, lane: string, fn: () => Promise<T>): Promise<T> {
  exclusiveShare.set(txn, lane)
  return fn().finally(() => exclusiveShare.delete(txn))
}

/** The plugins that expanded an alias target to itself: they don't check it again (haraka/Haraka#3710). */
const skippedRcpt = new WeakMap<object, ReadonlySet<string>>()

export function withSkipped<T>(txn: object, skip: ReadonlySet<string> | undefined, fn: () => Promise<T>): Promise<T> {
  if (skip === undefined) return fn()
  skippedRcpt.set(txn, skip)
  return fn().finally(() => skippedRcpt.delete(txn))
}

type Hook = (ctx: { readonly delivery?: DeliveryAttempt; readonly txn?: object | null }, ...args: unknown[]) => unknown

/**
 * Selects the plugins a hook runs, as v3 core's `run_hooks` select does. `get_mx` for a laned queue item runs only its
 * owner's hook: any other plugin's answer would send the mail where the owner never chose. A recipient without a lane
 * or in the `outbound` lane is routed by plugins that own no lane. A lane owner's `queue` and `queue_outbound` run
 * only for its own exclusive share, and `rcpt` skips the plugins `withSkipped` names. The binding stays the loader's
 * object (its prototype), which swaps in each reloaded config.
 */
export function scopeHooks(plugins: readonly KernelPlugin[], lanes: Lanes): KernelPlugin[] {
  return plugins.map((plugin) => {
    const def = plugin.definition
    const hooks = def.kind === 'plugin' ? (def.hooks as Record<string, Hook | undefined> | undefined) : undefined
    if (hooks === undefined) return plugin
    const owner = lanes.owns(def.name)
    const runs: Record<string, (ctx: Parameters<Hook>[0]) => boolean> = {
      get_mx: (ctx) => {
        const lane = ctx.delivery?.item.destination.lane
        return routedByDns(lane) ? !owner : lane === def.name
      },
      rcpt: (ctx) => !(ctx.txn && skippedRcpt.get(ctx.txn)?.has(def.name)),
      ...(owner && {
        queue: (ctx) => !!ctx.txn && exclusiveShare.get(ctx.txn) === def.name,
        queue_outbound: (ctx) => !!ctx.txn && exclusiveShare.get(ctx.txn) === def.name,
      }),
    }
    if (!Object.keys(runs).some((hook) => hooks[hook] !== undefined)) return plugin
    const scoped: Record<string, Hook | undefined> = { ...hooks }
    for (const [hook, when] of Object.entries(runs)) {
      const fn = hooks[hook]
      if (fn !== undefined) scoped[hook] = (ctx, ...args) => (when(ctx) ? fn(ctx, ...args) : undefined)
    }
    return Object.create(plugin, { definition: { value: { ...def, hooks: scoped } } })
  })
}
