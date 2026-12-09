import type { Cancellable, MailboxId } from '@haraka/core'
import { PRESETS } from '@haraka/core'
import type { DirectoryBackend, Principal } from '@haraka/auth'
import type { AccountStore, SharingService, StoreService } from '@haraka/store'
import { invalid, type ListSettings } from './settings.ts'

/** A list's archive: the INBOX of the list principal's own store account. */
export interface ListArchive {
  /**
   * Creates the list's account on first use and, unless `archiveAccess` is `off`, shares its INBOX read-only with the
   * list's members; else takes the share away. Throws `LIST_INVALID` when the directory gives the list no account.
   */
  setup(list: Principal, settings: ListSettings, signal?: Cancellable): Promise<void>
  append(list: Principal, bytes: Uint8Array, signal?: Cancellable): Promise<void>
  /** Posts in the archive; 0 before the first. */
  posts(list: Principal, signal?: Cancellable): Promise<number>
}

export interface ListArchiveOptions {
  readonly mail: StoreService
  readonly sharing: SharingService
  /** `admin` gives an account to a list principal saved before list principals had one. */
  readonly directory: Pick<DirectoryBackend, 'admin'>
  readonly now?: () => number
}

const inboxOf = async (store: AccountStore, signal?: Cancellable): Promise<MailboxId> => {
  const inbox = (await store.mailboxes(signal)).find((m) => m.name.toUpperCase() === 'INBOX')
  if (!inbox) throw new Error(`account ${store.account} has no INBOX`)
  return inbox.id
}

export function listArchive(o: ListArchiveOptions): ListArchive {
  const now = o.now ?? Date.now
  const accountOf = (list: Principal) => {
    if (list.account === null) throw new Error(`list ${list.name} has no store account`)
    return list.account
  }
  return {
    async setup(list, settings, signal) {
      const account = list.account ?? (await o.directory.admin?.upsertPrincipal(list, signal))?.account ?? null
      if (account === null) throw invalid('archive: the directory gives this list no store account')
      // the owner's first open creates the account
      const view = await o.sharing.openMail(await o.sharing.actor(list.id, signal), account, signal)
      try {
        const shared = settings.archive && settings.archiveAccess !== 'off'
        const rights = shared ? PRESETS.mailbox.read : null
        await view.setAcl(await inboxOf(view, signal), { identifier: list.id, rights }, signal)
      } finally {
        await view.close()
      }
    },

    async append(list, bytes, signal) {
      const store = await o.mail.open(accountOf(list), signal)
      try {
        const writer = store.blobWriter(signal)
        await writer.write(bytes)
        const blob = await writer.commit()
        await store.append(
          await inboxOf(store, signal),
          [{ blob, flags: [], internalDate: now() }],
          { protocol: 'deliver', session: null },
          signal,
        )
      } finally {
        await store.close()
      }
    },

    async posts(list, signal) {
      if (list.account === null) return 0
      const store = await o.mail.open(list.account, signal)
      try {
        return (await store.status(await inboxOf(store, signal), signal)).messages
      } finally {
        await store.close()
      }
    },
  }
}
