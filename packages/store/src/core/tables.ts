import type { BlobId, MailboxId, MessageId, Modseq, ThreadId, Uid, UidValidity } from '@haraka/core'
import type { MessageIndex } from '@haraka/message-index'
import type { Change } from '../changes.ts'
import type { AclEntry, Flag, SearchQuery, SpecialUse } from '../model.ts'
import type { QueryRow } from '../query.ts'

export interface AccountRow {
  /** The account MODSEQ counter: the last value handed out. */
  readonly modseq: Modseq
  /** The last UIDVALIDITY handed out; never reused (contract 1). */
  readonly uidValidity: UidValidity
  /** Change-log entries below this were trimmed; `changesSince(m)` with `m < trimmedBelow - 1` is expired. */
  readonly trimmedBelow: Modseq
  readonly nextMailbox: number
  /** Quota counters (contract 8). */
  readonly storage: number
  readonly messages: number
}

export interface MailboxRow {
  readonly id: MailboxId
  readonly name: string
  readonly specialUse: readonly SpecialUse[]
  readonly uidValidity: UidValidity
  readonly uidNext: Uid
  readonly highestModseq: Modseq
  /** Modseq of the last name, subscription, special-use or ACL change. */
  readonly modseq: Modseq
  readonly sortOrder: number
}

export interface MessageRow {
  readonly mailbox: MailboxId
  readonly uid: Uid
  readonly emailId: MessageId
  readonly threadId: ThreadId
  readonly blob: BlobId
  readonly size: number
  readonly internalDate: number
  readonly saveDate: number | null
  readonly flags: readonly Flag[]
  readonly modseq: Modseq
  /** Absent when the caller did not ask for it. */
  readonly index?: MessageIndex
}

export interface MailboxCounts {
  readonly messages: number
  readonly unseen: number
  readonly firstUnseen: Uid | null
  readonly deleted: number
  readonly size: number
  readonly keywords: readonly string[]
}

/**
 * The synchronous storage a `StoreEngine` runs on: rows in, rows out, no semantics. `atomic` runs `fn` as one unit:
 * if it throws, every write it made is undone. The in-memory tables and store-sqlite implement it; a driver whose
 * storage is async (Postgres) implements `AccountDriver` itself.
 */
export interface Tables {
  atomic<T>(fn: () => T): T
  account(): AccountRow
  setAccount(row: AccountRow): void
  mailboxes(): MailboxRow[]
  mailbox(id: MailboxId): MailboxRow | undefined
  mailboxByName(name: string): MailboxRow | undefined
  putMailbox(row: MailboxRow): void
  /** Also removes the mailbox's messages, ACL and metadata. */
  removeMailbox(id: MailboxId): void
  uids(mailbox: MailboxId): Uint32Array
  /** Ascending UIDs; only those that exist. */
  messages(mailbox: MailboxId, uids: readonly Uid[], withIndex: boolean): MessageRow[]
  /** Up to `limit` messages with `after` < uid <= `until` (default: no bound), ascending. */
  scan(mailbox: MailboxId, after: Uid, limit: number, withIndex: boolean, until?: Uid): MessageRow[]
  /**
   * One step of a query: messages with uid > `after` that may match `q`, ascending, at most `limit`, each with what
   * `q` reads. A superset is allowed: the engine checks every row with `matchesQuery`. `last` is the highest UID the
   * step covered, null when it reached the end of the mailbox.
   */
  search(
    mailbox: MailboxId,
    q: SearchQuery,
    after: Uid,
    limit: number,
  ): { readonly rows: QueryRow[]; readonly last: Uid | null }
  /** Up to `limit` UIDs with uid > `after` and modseq > `since`, ascending. */
  changedUids(mailbox: MailboxId, since: Modseq, after: Uid, limit: number): Uid[]
  counts(mailbox: MailboxId): MailboxCounts
  insertMessage(row: MessageRow & { readonly index: MessageIndex }): void
  setFlags(mailbox: MailboxId, uid: Uid, flags: readonly Flag[], modseq: Modseq): void
  deleteMessage(mailbox: MailboxId, uid: Uid): void
  addChange(change: Change): void
  /** Entries with `since < modseq <= until`, in modseq order then insertion order, at most `limit`. */
  changes(since: Modseq, until: Modseq, limit: number): Change[]
  /** UIDs of `expunge` entries for the mailbox with modseq > since. */
  expungedSince(mailbox: MailboxId, since: Modseq): Uid[]
  trimChanges(before: Modseq): number
  subscriptions(): string[]
  setSubscribed(name: string, subscribed: boolean): void
  acl(mailbox: MailboxId): AclEntry[]
  setAcl(mailbox: MailboxId, identifier: string, rights: string | null): void
  metadata(mailbox: MailboxId | null): { readonly name: string; readonly value: Uint8Array }[]
  setMetadata(mailbox: MailboxId | null, name: string, value: Uint8Array | null): void
  /** Distinct blob ids > `after`, ascending, at most `limit`. */
  blobs(after: string, limit: number): BlobId[]
}
