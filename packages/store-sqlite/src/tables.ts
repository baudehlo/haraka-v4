import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite'
import type { BlobId, MailboxId, MessageId, Modseq, ThreadId, Uid } from '@haraka/core'
import type { MessageIndex } from '@haraka/message-index'
import {
  type AccountRow,
  type AclEntry,
  type Change,
  type Flag,
  hasFlag,
  type MailboxCounts,
  type MailboxRow,
  type MessageRow,
  type SpecialUse,
  type Tables,
} from '@haraka/store'

type Row = Record<string, unknown>

const n = (v: unknown) => Number(v)
const big = (v: unknown) => BigInt(v as bigint)

const MESSAGE_COLUMNS = 'mailbox, uid, email_id, thread_id, blob, size, internal_date, save_date, flags, modseq'

function toMailbox(r: Row): MailboxRow {
  return {
    id: r.id as MailboxId,
    name: r.name as string,
    specialUse: JSON.parse(r.special_use as string) as SpecialUse[],
    uidValidity: n(r.uidvalidity),
    uidNext: n(r.uidnext),
    highestModseq: big(r.highest_modseq),
    modseq: big(r.modseq),
    sortOrder: n(r.sort_order),
  }
}

function toMessage(r: Row): MessageRow {
  const row: MessageRow = {
    mailbox: r.mailbox as MailboxId,
    uid: n(r.uid),
    emailId: r.email_id as MessageId,
    threadId: r.thread_id as ThreadId,
    blob: r.blob as BlobId,
    size: n(r.size),
    internalDate: n(r.internal_date),
    saveDate: r.save_date === null ? null : n(r.save_date),
    flags: JSON.parse(r.flags as string) as Flag[],
    modseq: big(r.modseq),
  }
  return r.idx === undefined ? row : { ...row, index: JSON.parse(r.idx as string) as MessageIndex }
}

function toChange(r: Row): Change {
  const data = JSON.parse(r.data as string) as object
  return { type: r.type, modseq: big(r.modseq), mailbox: r.mailbox, ...data } as Change
}

/** `Tables` over one account's SQLite file. Synchronous by nature: callers bound each call to one page. */
export class SqliteTables implements Tables {
  readonly db: DatabaseSync
  readonly #stmts = new Map<string, StatementSync>()
  #depth = 0

  constructor(db: DatabaseSync) {
    this.db = db
  }

  #q(sql: string): StatementSync {
    let stmt = this.#stmts.get(sql)
    if (!stmt) {
      stmt = this.db.prepare(sql)
      stmt.setReadBigInts(true)
      this.#stmts.set(sql, stmt)
    }
    return stmt
  }

  #all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.#q(sql).all(...params) as Row[]
  }

  #get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.#q(sql).get(...params) as Row | undefined
  }

  #run(sql: string, ...params: SQLInputValue[]): number {
    return n(this.#q(sql).run(...params).changes)
  }

  /** Nested savepoints; outside a transaction the outermost one is the transaction. */
  atomic<T>(fn: () => T): T {
    const name = `sp${this.#depth++}`
    this.db.exec(`SAVEPOINT ${name}`)
    try {
      const result = fn()
      this.db.exec(`RELEASE ${name}`)
      this.#depth--
      return result
    } catch (err) {
      this.db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`)
      this.#depth--
      throw err
    }
  }

  account(): AccountRow {
    const r = this.#get('SELECT * FROM account WHERE id = 1') as Row
    return {
      modseq: big(r.modseq),
      uidValidity: n(r.uidvalidity),
      trimmedBelow: big(r.trimmed_below),
      nextMailbox: n(r.next_mailbox),
      storage: n(r.storage),
      messages: n(r.messages),
    }
  }

  setAccount(a: AccountRow): void {
    this.#run(
      'UPDATE account SET modseq = ?, uidvalidity = ?, trimmed_below = ?, next_mailbox = ?, storage = ?, messages = ? WHERE id = 1',
      a.modseq,
      a.uidValidity,
      a.trimmedBelow,
      a.nextMailbox,
      a.storage,
      a.messages,
    )
  }

  mailboxes(): MailboxRow[] {
    return this.#all('SELECT * FROM mailbox').map(toMailbox)
  }

  mailbox(id: MailboxId): MailboxRow | undefined {
    const r = this.#get('SELECT * FROM mailbox WHERE id = ?', id)
    return r && toMailbox(r)
  }

  mailboxByName(name: string): MailboxRow | undefined {
    const r = this.#get('SELECT * FROM mailbox WHERE name = ?', name)
    return r && toMailbox(r)
  }

  putMailbox(m: MailboxRow): void {
    this.#run(
      `INSERT INTO mailbox (id, name, special_use, uidvalidity, uidnext, highest_modseq, modseq, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, special_use = excluded.special_use,
         uidnext = excluded.uidnext, highest_modseq = excluded.highest_modseq, modseq = excluded.modseq,
         sort_order = excluded.sort_order`,
      m.id,
      m.name,
      JSON.stringify(m.specialUse),
      m.uidValidity,
      m.uidNext,
      m.highestModseq,
      m.modseq,
      m.sortOrder,
    )
  }

  removeMailbox(id: MailboxId): void {
    this.#run('DELETE FROM message WHERE mailbox = ?', id)
    this.#run('DELETE FROM acl WHERE mailbox = ?', id)
    this.#run('DELETE FROM metadata WHERE mailbox = ?', id)
    this.#run('DELETE FROM mailbox WHERE id = ?', id)
  }

  uids(mailbox: MailboxId): Uint32Array {
    const rows = this.#q('SELECT uid FROM message WHERE mailbox = ? ORDER BY uid').all(mailbox) as Row[]
    return Uint32Array.from(rows, (r) => n(r.uid))
  }

  messages(mailbox: MailboxId, uids: readonly Uid[], withIndex: boolean): MessageRow[] {
    if (!uids.length) return []
    const cols = withIndex ? `${MESSAGE_COLUMNS}, idx` : MESSAGE_COLUMNS
    return this.#all(
      `SELECT ${cols} FROM message WHERE mailbox = ? AND uid IN (SELECT value FROM json_each(?)) ORDER BY uid`,
      mailbox,
      JSON.stringify(uids),
    ).map(toMessage)
  }

  scan(mailbox: MailboxId, after: Uid, limit: number, withIndex: boolean): MessageRow[] {
    const cols = withIndex ? `${MESSAGE_COLUMNS}, idx` : MESSAGE_COLUMNS
    return this.#all(
      `SELECT ${cols} FROM message WHERE mailbox = ? AND uid > ? ORDER BY uid LIMIT ?`,
      mailbox,
      after,
      limit,
    ).map(toMessage)
  }

  changedUids(mailbox: MailboxId, since: Modseq, after: Uid, limit: number): Uid[] {
    return this.#all(
      'SELECT uid FROM message WHERE mailbox = ? AND uid > ? AND modseq > ? ORDER BY uid LIMIT ?',
      mailbox,
      after,
      since,
      limit,
    ).map((r) => n(r.uid))
  }

  counts(mailbox: MailboxId): MailboxCounts {
    const r = this.#get(
      `SELECT count(*) AS messages, coalesce(sum(1 - seen), 0) AS unseen, coalesce(sum(deleted), 0) AS deleted,
         coalesce(sum(size), 0) AS size FROM message WHERE mailbox = ?`,
      mailbox,
    ) as Row
    const keywords = new Map<string, string>()
    for (const k of this.#all(
      `SELECT DISTINCT j.value AS k FROM message, json_each(message.flags) AS j
       WHERE message.mailbox = ? AND substr(j.value, 1, 1) != '\\'`,
      mailbox,
    ))
      if (!keywords.has((k.k as string).toLowerCase())) keywords.set((k.k as string).toLowerCase(), k.k as string)
    return {
      messages: n(r.messages),
      unseen: n(r.unseen),
      deleted: n(r.deleted),
      size: n(r.size),
      keywords: [...keywords.values()],
    }
  }

  insertMessage(m: MessageRow & { readonly index: MessageIndex }): void {
    this.#run(
      `INSERT INTO message (mailbox, uid, email_id, thread_id, blob, size, internal_date, save_date, flags, seen, deleted, modseq, idx)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      m.mailbox,
      m.uid,
      m.emailId,
      m.threadId,
      m.blob,
      m.size,
      m.internalDate,
      m.saveDate,
      JSON.stringify(m.flags),
      hasFlag(m.flags, '\\Seen') ? 1 : 0,
      hasFlag(m.flags, '\\Deleted') ? 1 : 0,
      m.modseq,
      JSON.stringify(m.index),
    )
  }

  setFlags(mailbox: MailboxId, uid: Uid, flags: readonly Flag[], modseq: Modseq): void {
    this.#run(
      'UPDATE message SET flags = ?, seen = ?, deleted = ?, modseq = ? WHERE mailbox = ? AND uid = ?',
      JSON.stringify(flags),
      hasFlag(flags, '\\Seen') ? 1 : 0,
      hasFlag(flags, '\\Deleted') ? 1 : 0,
      modseq,
      mailbox,
      uid,
    )
  }

  deleteMessage(mailbox: MailboxId, uid: Uid): void {
    this.#run('DELETE FROM message WHERE mailbox = ? AND uid = ?', mailbox, uid)
  }

  addChange(change: Change): void {
    const { type, modseq, mailbox, ...data } = change
    this.#run(
      'INSERT INTO change (modseq, type, mailbox, data) VALUES (?, ?, ?, ?)',
      modseq,
      type,
      mailbox,
      JSON.stringify(data),
    )
  }

  changes(since: Modseq, until: Modseq, limit: number): Change[] {
    return this.#all(
      'SELECT * FROM change WHERE modseq > ? AND modseq <= ? ORDER BY modseq, pos LIMIT ?',
      since,
      until,
      Math.min(limit, Number.MAX_SAFE_INTEGER),
    ).map(toChange)
  }

  expungedSince(mailbox: MailboxId, since: Modseq): Uid[] {
    const out: Uid[] = []
    for (const r of this.#all(
      "SELECT data FROM change WHERE type = 'expunge' AND mailbox = ? AND modseq > ?",
      mailbox,
      since,
    )) {
      const { uids } = JSON.parse(r.data as string) as { uids: { ranges: [number, number][] } }
      for (const [first, last] of uids.ranges) for (let u = first; u <= last; u++) out.push(u)
    }
    return out
  }

  trimChanges(before: Modseq): number {
    return this.#run('DELETE FROM change WHERE modseq < ?', before)
  }

  subscriptions(): string[] {
    return this.#all('SELECT name FROM subscription').map((r) => r.name as string)
  }

  setSubscribed(name: string, subscribed: boolean): void {
    if (subscribed) this.#run('INSERT OR IGNORE INTO subscription (name) VALUES (?)', name)
    else this.#run('DELETE FROM subscription WHERE name = ?', name)
  }

  acl(mailbox: MailboxId): AclEntry[] {
    return this.#all('SELECT identifier, rights FROM acl WHERE mailbox = ? ORDER BY identifier', mailbox).map((r) => ({
      identifier: r.identifier as string,
      rights: r.rights as string,
    }))
  }

  setAcl(mailbox: MailboxId, identifier: string, rights: string | null): void {
    if (rights === null) this.#run('DELETE FROM acl WHERE mailbox = ? AND identifier = ?', mailbox, identifier)
    else
      this.#run(
        'INSERT INTO acl (mailbox, identifier, rights) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET rights = excluded.rights',
        mailbox,
        identifier,
        rights,
      )
  }

  metadata(mailbox: MailboxId | null): { readonly name: string; readonly value: Uint8Array }[] {
    return this.#all('SELECT name, value FROM metadata WHERE mailbox = ?', mailbox ?? '').map((r) => ({
      name: r.name as string,
      value: r.value as Uint8Array,
    }))
  }

  setMetadata(mailbox: MailboxId | null, name: string, value: Uint8Array | null): void {
    if (value === null) this.#run('DELETE FROM metadata WHERE mailbox = ? AND name = ?', mailbox ?? '', name)
    else
      this.#run(
        'INSERT INTO metadata (mailbox, name, value) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value',
        mailbox ?? '',
        name,
        value,
      )
  }

  blobs(after: string, limit: number): BlobId[] {
    return this.#all('SELECT DISTINCT blob FROM message WHERE blob > ? ORDER BY blob LIMIT ?', after, limit).map(
      (r) => r.blob as BlobId,
    )
  }
}
