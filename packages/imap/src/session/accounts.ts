import type { AccountId, Cancellable } from '@haraka/core'
import { type AccessibleAccount, type Actor, type MailboxInfo, type MailView, type SharingService, StoreError } from '@haraka/store'
import { placeOf, type SharedNamespaces } from '../namespace.ts'
import { DELIMITER } from './list.ts'

/** A mailbox name in the account that holds it: `path` is its name there, `prefix` what the wire name adds. */
export interface Place {
  readonly view: MailView
  readonly path: string
  readonly prefix: string
}

/** INBOX is case-insensitive (RFC 9051 §5.1). */
export function normalName(name: string): string {
  return /^inbox(\/|$)/i.test(name) ? `INBOX${name.slice(5)}` : name
}

const hidden = (err: unknown) => err instanceof StoreError && err.code === 'STORE_NO_MAILBOX'

/**
 * The accounts one session sees (docs/s0-share/DESIGN.md §5.1): its own at the root, other users' under
 * `<other>/<owner login>/` and shared accounts' under `<shared>/<account name>/`. Every account, the own one too, is
 * a `MailView`, so the store decides every right; the account list only places names and may be stale (a grant
 * fires `watchAccess`, a miss re-reads it once).
 */
export class SessionAccounts {
  readonly own: MailView
  readonly #sharing: SharingService
  readonly #actor: Actor
  readonly #ns: SharedNamespaces
  readonly #signal: Cancellable
  readonly #views = new Map<AccountId, MailView>()
  #list: readonly AccessibleAccount[] | null = null
  readonly #unwatch: () => void

  constructor(sharing: SharingService, actor: Actor, own: MailView, ns: SharedNamespaces, signal: Cancellable) {
    this.#sharing = sharing
    this.#actor = actor
    this.own = own
    this.#ns = ns
    this.#signal = signal
    this.#unwatch = sharing.watchAccess(actor, () => (this.#list = null), signal)
  }

  get actor(): Actor {
    return this.#actor
  }

  get namespaces(): SharedNamespaces {
    return this.#ns
  }

  /** Other users' and shared accounts with mail, by owner name; `fresh` re-reads the share index. */
  async others(fresh = false): Promise<readonly AccessibleAccount[]> {
    if (fresh || this.#list === null)
      this.#list = (await this.#sharing.accounts(this.#actor, this.#signal)).filter(
        (a) => a.namespace !== 'personal' && (a.kinds.includes('mailbox') || a.mayCreate.mailbox),
      )
    return this.#list
  }

  prefixOf(a: AccessibleAccount): string {
    return `${this.#ns[a.namespace as 'other' | 'shared']}${DELIMITER}${a.owner.name}${DELIMITER}`
  }

  /** The account's view, opened once per session; null when the actor knows nothing there (rule 2). */
  async view(account: AccountId): Promise<MailView | null> {
    const open = this.#views.get(account)
    if (open) return open
    try {
      const view = await this.#sharing.openMail(this.#actor, account, this.#signal)
      this.#views.set(account, view)
      return view
    } catch (err) {
      if (hidden(err)) return null
      throw err
    }
  }

  /**
   * Where a wire name points: a place, `root` for a namespace prefix or an owner's root (`\Noselect` placeholders),
   * or `unknown` for an owner the actor sees nothing of.
   */
  async resolve(name: string): Promise<Place | 'root' | 'unknown'> {
    const place = placeOf(name, DELIMITER, this.#ns)
    if (place.namespace === 'personal') return { view: this.own, path: normalName(name), prefix: '' }
    if (place.owner === null || place.owner === '' || place.path === '') return 'root'
    const owner = place.owner.toLowerCase()
    const match = (list: readonly AccessibleAccount[]) =>
      list.find((a) => a.namespace === place.namespace && a.owner.name.toLowerCase() === owner)
    const account = match(await this.others()) ?? match(await this.others(true))
    const view = account && (await this.view(account.account))
    if (!account || !view) return 'unknown'
    return { view, path: normalName(place.path), prefix: this.prefixOf(account) }
  }

  /** The own account, then every other one the actor can open, with their wire prefixes. */
  async all(): Promise<{ readonly view: MailView; readonly prefix: string; readonly account: AccessibleAccount | null }[]> {
    const out: { view: MailView; prefix: string; account: AccessibleAccount | null }[] = [
      { view: this.own, prefix: '', account: null },
    ]
    for (const a of await this.others(true)) {
      const view = await this.view(a.account)
      if (view) out.push({ view, prefix: this.prefixOf(a), account: a })
    }
    return out
  }

  async close(): Promise<void> {
    this.#unwatch()
    const views = [...this.#views.values()]
    this.#views.clear()
    await Promise.all([this.own.close(), ...views.map((v) => v.close())])
  }
}

/** The mailbox `path` names in `view`, when the actor knows it (rule 2). */
export async function findMailbox(view: MailView, path: string, signal?: Cancellable): Promise<MailboxInfo | null> {
  // until s1-store's MailView.find lands on main: listed mailboxes only
  const find = (view as { find?: (name: string, signal?: Cancellable) => Promise<MailboxInfo | null> }).find
  if (find) return find.call(view, path, signal)
  return (await view.mailboxes(signal)).find((m) => m.name === path) ?? null
}
