import type { AccountId, Cancellable } from '@haraka/core'
import { beaconMatches, type ChangeBeacon, type MailboxSet } from '@haraka/store'

/**
 * Sent to a subscriber when its account's remote subscription is (re)established: on the first subscription of an
 * account in this process and after every reconnect. Beacons may have been missed before it, so the subscriber must
 * pull `changesSince` from its last known MODSEQ.
 */
export const resyncBeacon = (account: AccountId): ChangeBeacon => ({ account, mailbox: null, modseq: 0n, types: [] })

export const isResyncBeacon = (beacon: ChangeBeacon): boolean => beacon.types.length === 0

interface Subscriber {
  readonly set: MailboxSet
  readonly listener: (beacon: ChangeBeacon) => void
}

/** The local side of a remote notifier: `first`/`last` fire when an account gains its first or loses its last listener. */
export function createSubscriptions(hooks: { first(account: AccountId): void; last(account: AccountId): void }) {
  const byAccount = new Map<AccountId, Set<Subscriber>>()
  return {
    accounts: () => byAccount.keys(),
    add(account: AccountId, set: MailboxSet, listener: (beacon: ChangeBeacon) => void, signal?: Cancellable) {
      const sub: Subscriber = { set, listener }
      const off = () => {
        signal?.removeEventListener('abort', off)
        const subs = byAccount.get(account)
        if (!subs?.delete(sub) || subs.size) return
        byAccount.delete(account)
        hooks.last(account)
      }
      if (signal?.aborted) return off
      let subs = byAccount.get(account)
      if (!subs) {
        subs = new Set()
        byAccount.set(account, subs)
        hooks.first(account)
      }
      subs.add(sub)
      signal?.addEventListener('abort', off)
      return off
    },
    /** listeners run in a microtask, as with the in-process notifier */
    deliver(beacon: ChangeBeacon) {
      for (const sub of byAccount.get(beacon.account) ?? []) {
        if (beaconMatches(sub.set, beacon)) queueMicrotask(() => sub.listener(beacon))
      }
    },
    resync(account: AccountId) {
      const beacon = resyncBeacon(account)
      for (const sub of byAccount.get(account) ?? []) queueMicrotask(() => sub.listener(beacon))
    },
    clear: () => byAccount.clear(),
  }
}

export interface WireBeacon {
  readonly account: string
  readonly mailbox: string | null
  /** decimal: JSON has no bigint */
  readonly modseq: string
  readonly types: readonly string[]
}

export const toWire = (b: ChangeBeacon): WireBeacon => ({ ...b, modseq: b.modseq.toString() })

export const fromWire = (w: WireBeacon): ChangeBeacon =>
  ({ account: w.account, mailbox: w.mailbox, modseq: BigInt(w.modseq), types: w.types }) as ChangeBeacon
