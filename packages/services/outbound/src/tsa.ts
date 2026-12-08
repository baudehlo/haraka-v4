import type { AutomationAction, Limits } from './shaping.ts'

/** One reply that matched an automation rule on one egress path; workers report these to the coordinator. */
export interface ShapingEvent {
  readonly rule: string
  readonly action: AutomationAction
  readonly source: string
  readonly site: string
  readonly threshold: number
  readonly windowMs: number
  readonly durationMs: number
  readonly set: Limits
  /** The reply that matched, shortened. */
  readonly text: string
}

/**
 * A temporary change to shaping, made when a rule fired; it ends at `expiresAt`. `throttle` and `suspend` are for one
 * path (source and site), `suspend_site` for every source at the site, `suspend_source` for the source at every site.
 */
export interface ShapingOverride {
  readonly id: string
  readonly rule: string
  readonly action: AutomationAction
  readonly source: string | null
  readonly site: string | null
  readonly set: Limits
  readonly reason: string
  readonly createdAt: number
  readonly expiresAt: number
  /** How often the rule fired in a row; each repeat doubles the duration, up to `MAX_ESCALATION` times it. */
  readonly triggers: number
}

/**
 * Where automation state lives. Workers report matches and receive the live overrides. One host: in the supervisor,
 * reached over the workers' IPC channel, or in the process itself without a supervisor. A cluster backend (shared by
 * every node's supervisor) implements the same interface.
 */
export interface ShapingBackend {
  report(event: ShapingEvent): void
  overrides(): readonly ShapingOverride[]
  /** Called with every override list published after this call. */
  subscribe(fn: (overrides: readonly ShapingOverride[]) => void): () => void
  close(): void
}

export const MAX_ESCALATION = 8
/** Distinct (rule, source, site) keys with matches being counted; the oldest key goes first. */
const MAX_KEYS = 10_000

const scope = (e: ShapingEvent) => ({
  source: e.action === 'suspend_site' ? null : e.source,
  site: e.action === 'suspend_source' ? null : e.site,
})

/** The key an event's matches are counted under, which is also the id of the override it fires. */
export function overrideId(e: ShapingEvent): string {
  const { source, site } = scope(e)
  return `${e.rule}|${source ?? '*'}|${site ?? '*'}`
}

/**
 * The override a rule firing at `now` publishes. A repeat while the last override is live (or just ended) means the
 * path is still unwelcome: back off longer.
 */
export function fireOverride(e: ShapingEvent, prev: ShapingOverride | undefined, now: number): ShapingOverride {
  const triggers = prev && prev.expiresAt + e.durationMs > now ? prev.triggers + 1 : 1
  const durationMs = e.durationMs * Math.min(MAX_ESCALATION, 2 ** (triggers - 1))
  return {
    id: overrideId(e),
    rule: e.rule,
    action: e.action,
    ...scope(e),
    set: e.set,
    reason: e.text,
    createdAt: now,
    expiresAt: now + durationMs,
    triggers,
  }
}

/** An ended override is kept one duration longer, so a repeat in that time escalates. */
export const forgotten = (o: ShapingOverride, now: number): boolean => o.expiresAt + (o.expiresAt - o.createdAt) <= now

/** Counts matches per key in a sliding window and publishes overrides with a TTL; all in memory. */
export class MemoryShapingCoordinator implements ShapingBackend {
  readonly #now: () => number
  readonly #hits = new Map<string, number[]>()
  readonly #live = new Map<string, ShapingOverride>()
  readonly #subs = new Set<(o: readonly ShapingOverride[]) => void>()
  #timer: NodeJS.Timeout | null = null

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  report(e: ShapingEvent): void {
    const now = this.#now()
    const id = overrideId(e)
    const hits = (this.#hits.get(id) ?? []).filter((t) => t > now - e.windowMs)
    hits.push(now)
    this.#hits.delete(id)
    if (hits.length < e.threshold) {
      this.#hits.set(id, hits)
      while (this.#hits.size > MAX_KEYS) this.#hits.delete(this.#hits.keys().next().value as string)
      return
    }
    this.#live.set(id, fireOverride(e, this.#live.get(id), now))
    this.#publish()
  }

  overrides(): readonly ShapingOverride[] {
    const now = this.#now()
    return [...this.#live.values()].filter((o) => o.expiresAt > now)
  }

  subscribe(fn: (o: readonly ShapingOverride[]) => void): () => void {
    this.#subs.add(fn)
    return () => this.#subs.delete(fn)
  }

  /** Drops ended overrides (kept one duration longer, for escalation) and wakes at the next end. */
  #publish(): void {
    const now = this.#now()
    for (const [id, o] of this.#live) if (forgotten(o, now)) this.#live.delete(id)
    const live = this.overrides()
    for (const fn of this.#subs) fn(live)
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    const next = Math.min(...live.map((o) => o.expiresAt))
    if (Number.isFinite(next)) {
      this.#timer = setTimeout(() => this.#publish(), Math.max(0, next - now) + 1)
      this.#timer.unref()
    }
  }

  close(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    this.#subs.clear()
  }
}

export const SHAPING_REPORT = 'haraka:shaping:report'
export const SHAPING_OVERRIDES = 'haraka:shaping:overrides'

export interface ShapingChannel {
  send(msg: unknown): void
  on(event: 'message', fn: (msg: unknown) => void): void
  off(event: 'message', fn: (msg: unknown) => void): void
}

/** A supervised worker's backend: reports go to the supervisor, which runs the coordinator for every worker. */
export function ipcShapingBackend(
  channel: ShapingChannel = {
    send: (m) => process.send?.(m),
    on: (ev, fn) => void process.on(ev, fn),
    off: (ev, fn) => void process.off(ev, fn),
  },
): ShapingBackend {
  let live: readonly ShapingOverride[] = []
  const subs = new Set<(o: readonly ShapingOverride[]) => void>()
  const onMessage = (msg: unknown) => {
    const m = msg as { type?: unknown; overrides?: unknown }
    if (m?.type !== SHAPING_OVERRIDES || !Array.isArray(m.overrides)) return
    live = m.overrides as ShapingOverride[]
    for (const fn of subs) fn(live)
  }
  channel.on('message', onMessage)
  return {
    report: (event) => channel.send({ type: SHAPING_REPORT, event }),
    overrides: () => live,
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
    close() {
      channel.off('message', onMessage)
      subs.clear()
    },
  }
}

/**
 * The supervisor's side: `message` handles a worker's report, `ready` brings a new worker up to date, and every
 * change goes to all workers through `broadcast`.
 */
export function shapingHub(coordinator: ShapingBackend, broadcast: (msg: unknown) => void) {
  const unsubscribe = coordinator.subscribe((overrides) => broadcast({ type: SHAPING_OVERRIDES, overrides }))
  return {
    /** True when `msg` was a shaping report. */
    message(msg: unknown): boolean {
      const m = msg as { type?: unknown; event?: unknown }
      if (m?.type !== SHAPING_REPORT || typeof m.event !== 'object' || m.event === null) return false
      coordinator.report(m.event as ShapingEvent)
      return true
    },
    ready(send: (msg: unknown) => void): void {
      send({ type: SHAPING_OVERRIDES, overrides: coordinator.overrides() })
    },
    close(): void {
      unsubscribe()
      coordinator.close()
    },
  }
}
