import type { AccountId, Cancellable, MailboxId, MessageId, Modseq } from '@haraka/core'
import type { IndexedText } from '@haraka/message-index'
import type { TextField } from './model.ts'

export interface TextTerm {
  readonly field: TextField | 'header'
  /** For `header`. */
  readonly header?: string
  readonly value: string
}

export interface TextQuery {
  readonly op: 'and' | 'or'
  readonly terms: readonly TextTerm[]
  /** Optional semantic query (JMAP, webmail); IMAP never sets it. */
  readonly semantic?: { readonly text: string; readonly k: number }
}

export interface SearchCapabilities {
  /** True: candidates are exact IMAP substring matches, so the verify step may be skipped. */
  readonly substring: boolean
  readonly ranking: boolean
  readonly semantic: boolean
  readonly languages: readonly string[]
}

export interface RankedHit {
  readonly id: MessageId
  readonly score: number
}

/**
 * The search index (08 §6.3). It returns a superset of matches (candidates); `AccountStore.search` verifies each
 * candidate against the stored text, and also scans every message above `watermark`, so index lag never causes a miss.
 */
export interface SearchIndex {
  readonly name: string
  capabilities(): SearchCapabilities
  index(account: AccountId, id: MessageId, modseq: Modseq, text: IndexedText, signal?: Cancellable): Promise<void>
  remove(account: AccountId, ids: readonly MessageId[], signal?: Cancellable): Promise<void>
  /** Paged; `mailbox` null = all mailboxes of the account (JMAP, MULTISEARCH). */
  candidates(
    account: AccountId,
    mailbox: MailboxId | null,
    q: TextQuery,
    signal?: Cancellable,
  ): AsyncIterable<readonly MessageId[]>
  /** JMAP `Email/query` with text: engine ranking, no IMAP verify. Present when `capabilities().ranking`. */
  ranked?(
    account: AccountId,
    mailbox: MailboxId | null,
    q: TextQuery,
    limit: number,
    signal?: Cancellable,
  ): Promise<readonly RankedHit[]>
  /** Highest MODSEQ such that every message at or below it is indexed. */
  watermark(account: AccountId, signal?: Cancellable): Promise<Modseq>
  /** Drop and rebuild one account (after a driver change or corruption). */
  reset(account: AccountId, signal?: Cancellable): Promise<void>
  close(): Promise<void>
}
