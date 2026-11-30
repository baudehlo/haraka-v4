import type { AccountId, Logger } from '@haraka/core'
import { JmapAccount } from '../account.ts'
import { groupwareOf } from '../calendars/gw.ts'

/** Type name → state string, for one account. */
export type TypeState = Record<string, string>

/** RFC 8620 §7.1 StateChange `changed`: account id → changed types and their new states. */
export type Changed = Record<string, TypeState>

const OBJECT_TYPES = ['Identity', 'EmailSubmission', 'VacationResponse', 'PushSubscription'] as const

/** Every pushable type's current state for the account (RFC 8620 §7.1). */
export async function accountStates(account: JmapAccount): Promise<TypeState> {
  const v = account.view
  const out: TypeState = {
    Mailbox: String(v.states.Mailbox),
    Email: String(v.states.Email),
    Thread: String(v.states.Thread),
    EmailDelivery: String(v.states.EmailDelivery),
    Quota: String(v.states.Email),
  }
  for (const t of OBJECT_TYPES) out[t] = JmapAccount.state(await account.objects(t))
  const gw = groupwareOf(account)
  if (gw) Object.assign(out, await gw.pushStates(account))
  return out
}

interface Listener {
  readonly accounts: ReadonlySet<AccountId>
  readonly types: ReadonlySet<string> | null
  readonly last: Map<AccountId, TypeState>
  readonly send: (changed: Changed) => void
}

/**
 * Fans store beacons out to push channels (EventSource, WebSocket, Web Push). One store watch per account with
 * listeners; each beacon syncs the view and sends each listener the types whose state differs from what it last saw.
 */
export class PushHub {
  readonly #open: (account: AccountId) => Promise<JmapAccount>
  readonly #log: Logger
  readonly #listeners = new Set<Listener>()
  readonly #watches = new Map<AccountId, { stop: () => void; timer: NodeJS.Timeout | null }>()
  readonly #debounceMs: number

  constructor(open: (account: AccountId) => Promise<JmapAccount>, log: Logger, debounceMs = 20) {
    this.#open = open
    this.#log = log
    this.#debounceMs = debounceMs
  }

  /** Starts pushing; `initial` are the states the client already has (WebSocket pushState), else the current ones. */
  async subscribe(
    accounts: readonly AccountId[],
    types: readonly string[] | null,
    send: (changed: Changed) => void,
    initial?: Readonly<Record<string, TypeState>>,
  ): Promise<() => void> {
    const listener: Listener = {
      accounts: new Set(accounts),
      types: types === null || types.includes('*') ? null : new Set(types),
      last: new Map(),
      send,
    }
    for (const id of accounts) {
      const account = await this.#open(id)
      await account.view.sync()
      listener.last.set(id, initial?.[id] ?? (await accountStates(account)))
      this.#watch(id, account)
    }
    this.#listeners.add(listener)
    if (initial) for (const id of accounts) await this.#notify(id)
    return () => {
      this.#listeners.delete(listener)
      for (const id of accounts)
        if (![...this.#listeners].some((l) => l.accounts.has(id))) {
          this.#watches.get(id)?.stop()
          this.#watches.delete(id)
        }
    }
  }

  #watch(id: AccountId, account: JmapAccount) {
    if (this.#watches.has(id)) return
    const entry: { stop: () => void; timer: NodeJS.Timeout | null } = { stop: () => {}, timer: null }
    const changed = () => {
      if (entry.timer) return
      entry.timer = setTimeout(() => {
        entry.timer = null
        this.#notify(id).catch((err) => this.#log.warn(`push for ${id} failed`, err as Error))
      }, this.#debounceMs)
    }
    const unwatch = account.store.watch({ type: 'account' }, changed)
    const unwatchGroupware = groupwareOf(account)?.watch(account, changed)
    entry.stop = () => {
      unwatch()
      unwatchGroupware?.()
      if (entry.timer) clearTimeout(entry.timer)
    }
    this.#watches.set(id, entry)
  }

  /** Sends what changed for one account; also called after a request that may have changed it. */
  async #notify(id: AccountId): Promise<void> {
    const listeners = [...this.#listeners].filter((l) => l.accounts.has(id))
    if (!listeners.length) return
    const account = await this.#open(id)
    await account.view.sync()
    const now = await accountStates(account)
    for (const l of listeners) {
      const last = l.last.get(id) ?? {}
      const changed: TypeState = {}
      for (const [type, state] of Object.entries(now))
        if (state !== last[type] && (l.types === null || l.types.has(type))) changed[type] = state
      l.last.set(id, now)
      if (Object.keys(changed).length) l.send({ [id]: changed })
    }
  }

  /** Whether any channel listens to the account. */
  watching(id: AccountId): boolean {
    return this.#watches.has(id)
  }

  close(): void {
    for (const w of this.#watches.values()) w.stop()
    this.#watches.clear()
    this.#listeners.clear()
  }
}
