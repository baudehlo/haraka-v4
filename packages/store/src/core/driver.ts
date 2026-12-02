import type { AccountId, BlobId, Cancellable, MailboxId, MessageId, Uid } from '@haraka/core'
import type { AccountDriver } from '../driver.ts'
import type { SearchQuery } from '../model.ts'
import { uidSet } from '../uidset.ts'
import type { StoreEngine, UserScope } from './engine.ts'

/**
 * How engine calls execute. The in-memory driver runs them at once; store-sqlite runs them inside its group-commit
 * transaction and resolves after COMMIT. Either way each call is one atomic unit and holds the loop for one page.
 */
export type EngineRunner = <T>(fn: () => T, signal?: Cancellable) => Promise<T>

export interface EngineDriverOptions {
  readonly run: EngineRunner
  /** Rows per call: the 5 ms step rule (05 §8.3). */
  readonly pageSize: number
  /** Opened for a sharee (`AccountOpenOptions.perUser`). */
  readonly user?: UserScope
}

/** An `AccountDriver` over a `StoreEngine`: paging, signals, the runner and the per-user scope, nothing else. */
export function engineDriver(engine: StoreEngine, opts: EngineDriverOptions): AccountDriver {
  const { run, pageSize, user } = opts
  const step = async <T>(fn: () => T, signal?: Cancellable) => {
    signal?.throwIfAborted()
    return run(fn, signal)
  }
  const pagesOf = async function* <T>(
    next: (after: Uid) => { readonly items: T[]; readonly last: Uid | null },
    signal?: Cancellable,
  ) {
    let after = 0
    for (;;) {
      const page = await step(() => next(after), signal)
      if (page.items.length) yield page.items
      if (page.last === null) return
      after = page.last
    }
  }
  const queryUids = async (mailbox: MailboxId, q: SearchQuery, signal?: Cancellable) => {
    const found: Uid[] = []
    for await (const uids of pagesOf((after) => {
      const p = engine.queryPage(mailbox, q, after, pageSize, user)
      return { items: p.uids, last: p.last }
    }, signal))
      found.push(...uids)
    return found
  }
  return {
    account: engine.account as AccountId,
    mailboxes: (signal) => step(() => engine.mailboxes(user), signal),
    status: (mailbox, signal) => step(() => engine.status(mailbox, user), signal),
    uids: (mailbox, signal) => step(() => engine.uids(mailbox), signal),
    meta: (mailbox, uids, fields, signal) =>
      pagesOf((after) => engine.metaPage(mailbox, uids, after, pageSize, fields, user), signal),
    changedUids: (mailbox, since, signal) =>
      pagesOf((after) => {
        const items = engine.changedUids(mailbox, since, after, pageSize, user)
        return { items, last: items.length < pageSize ? null : (items.at(-1) as Uid) }
      }, signal),
    vanished: (mailbox, since, within, signal) => step(() => engine.vanished(mailbox, since, within), signal),
    append: (mailbox, messages, signal) => step(() => engine.append(mailbox, messages, user), signal),
    setFlags: (mailbox, uids, change, unchangedSince, signal) =>
      step(() => engine.setFlags(mailbox, uids, change, unchangedSince, user), signal),
    copy: (from, uids, to, move, signal) => step(() => engine.copy({ from, uids, to, move }), signal),
    expunge: (mailbox, uids, signal) => step(() => engine.expunge(mailbox, uids), signal),
    replace: (mailbox, old, message, signal) => step(() => engine.replace(mailbox, old, message, user), signal),
    async query(mailbox, q, signal) {
      if (mailbox !== null) return uidSet(await queryUids(mailbox, q, signal))
      const ids: MessageId[] = []
      for (const mb of await step(() => engine.mailboxes(), signal)) {
        for await (const page of pagesOf((after) => {
          const p = engine.emailIdsPage(mb.id, q, after, pageSize, user)
          return { items: p.ids, last: p.last }
        }, signal))
          ids.push(...page)
      }
      return ids
    },
    async sort(mailbox, keys, within, signal) {
      const members = await step(() => engine.members(mailbox, within), signal)
      return Uint32Array.from(await step(() => engine.sortRows(mailbox, keys, members), signal))
    },
    createMailbox: (name, o, signal) => step(() => engine.createMailbox(name, o), signal),
    renameMailbox: (mailbox, name, signal) => step(() => engine.renameMailbox(mailbox, name), signal),
    deleteMailbox: (mailbox, signal) => step(() => engine.deleteMailbox(mailbox), signal),
    updateMailbox: (mailbox, patch, signal) => step(() => engine.updateMailbox(mailbox, patch), signal),
    setSubscribed: (name, subscribed, signal) => step(() => engine.setSubscribed(name, subscribed, user), signal),
    subscriptions: (signal) => step(() => engine.subscriptions(user), signal),
    getAcl: (mailbox, signal) => step(() => engine.getAcl(mailbox), signal),
    setAcl: (mailbox, entry, signal) => step(() => engine.setAcl(mailbox, entry), signal),
    getMetadata: (mailbox, names, o, signal) => step(() => engine.getMetadata(mailbox, names, o, user), signal),
    setMetadata: (mailbox, entries, signal) => step(() => engine.setMetadata(mailbox, entries, user), signal),
    quota: (signal) => step(() => engine.quota(), signal),
    changesSince: (since, limit, signal) => step(() => engine.changesSince(since, limit, user), signal),
    highestModseq: (signal) => step(() => engine.highestModseq(), signal),
    // no runner: the mark is not stored, so it needs no transaction (contract 11)
    async claimRecent(mailbox, through, signal) {
      signal?.throwIfAborted()
      return engine.claimRecent(mailbox, through)
    },
    trimTombstones: (before, signal) => step(() => engine.trimTombstones(before), signal),
    async *blobs(signal) {
      let after = ''
      for (;;) {
        const ids = await step(() => engine.blobs(after, pageSize), signal)
        if (ids.length) yield ids
        if (ids.length < pageSize) return
        after = ids.at(-1) as BlobId
      }
    },
    verify: (signal) => step(() => engine.verify(), signal),
    /** The engine outlives one opener; the owning driver closes the storage. */
    close: async () => {},
  }
}
