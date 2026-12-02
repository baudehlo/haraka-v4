import { type AccountId, type Cancellable, createServiceRef, type Uid } from '@haraka/core'
import type { MailboxInfo } from '@haraka/store'

export type ImapSieveCause = 'APPEND' | 'COPY' | 'FLAG'

export interface ImapSieveEvent {
  readonly account: AccountId
  readonly user: string
  readonly email: string | null
  readonly mailbox: MailboxInfo
  readonly uids: readonly Uid[]
  readonly cause: ImapSieveCause
  readonly changedFlags?: readonly string[]
}

/** RFC 6785 IMAP Sieve runner invoked after IMAP APPEND, COPY, MOVE, REPLACE, and STORE commits. */
export interface ImapSieveRunner {
  handle(event: ImapSieveEvent, signal?: Cancellable): Promise<void>
}

export const imapSieveRef = createServiceRef<ImapSieveRunner>('imapsieve')
