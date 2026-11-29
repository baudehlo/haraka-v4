import type { MessageId, ThreadId } from '@haraka/core'
import type { SearchQuery, TextField } from '@haraka/store'
import { hasFlag, uidsOf } from '@haraka/store'
import { type Args, isObject, optBool, optInt, optObject, optStr, optUint, str } from '../args.ts'
import type { JmapAccount } from '../account.ts'
import type { MethodContext } from '../dispatch.ts'
import { MethodError } from '../errors.ts'
import type { AccountResolver } from '../standard.ts'
import type { EmailRec } from '../view.ts'
import { flagOf, indexes } from './email.ts'

/** Results are cut here when the client asks for more (RFC 8620 §5.5 lets the server limit). */
export const MAX_QUERY_LIMIT = 1000

/** Sort keys are stored `i;unicode-casemap`-mapped (equal to `i;ascii-casemap` on ASCII); `i;octet` cannot be honoured. */
export const COLLATIONS = ['i;ascii-casemap', 'i;unicode-casemap']

type Filter = Readonly<Record<string, unknown>>

const TEXT_CONDITIONS: Readonly<Record<string, TextField>> = {
  text: 'text',
  from: 'from',
  to: 'to',
  cc: 'cc',
  bcc: 'bcc',
  subject: 'subject',
  body: 'body',
}

const CONDITIONS = new Set([
  'inMailbox',
  'inMailboxOtherThan',
  'before',
  'after',
  'minSize',
  'maxSize',
  'allInThreadHaveKeyword',
  'someInThreadHaveKeyword',
  'noneInThreadHaveKeyword',
  'hasKeyword',
  'notKeyword',
  'hasAttachment',
  'header',
  ...Object.keys(TEXT_CONDITIONS),
])

function utc(value: unknown, name: string): number {
  const ms = typeof value === 'string' && /Z$/.test(value) ? Date.parse(value) : Number.NaN
  if (Number.isNaN(ms)) throw new MethodError('invalidArguments', `${name} must be a UTCDate`)
  return ms
}

/** The text leaves of a filter as store queries, keyed by their JSON so each runs once. */
function textQueries(filter: Filter, into = new Map<string, SearchQuery>()): Map<string, SearchQuery> {
  if ('operator' in filter) {
    for (const c of (filter.conditions as Filter[]) ?? []) textQueries(c, into)
    return into
  }
  for (const [k, v] of Object.entries(filter)) {
    if (k in TEXT_CONDITIONS) {
      if (typeof v !== 'string') throw new MethodError('invalidArguments', `${k} must be a string`)
      into.set(JSON.stringify([k, v]), { key: 'text', field: TEXT_CONDITIONS[k] as TextField, value: v })
    } else if (k === 'header') {
      if (!Array.isArray(v) || !v.length || v.length > 2 || !v.every((x) => typeof x === 'string'))
        throw new MethodError('invalidArguments', 'header must be [name] or [name, value]')
      into.set(JSON.stringify([k, v]), { key: 'header', name: v[0] as string, value: (v[1] as string) ?? '' })
    }
  }
  return into
}

/** Conditions and sort properties on values an email never changes (RFC 8620 §5.6 upToId). */
const IMMUTABLE = new Set([
  'before',
  'after',
  'minSize',
  'maxSize',
  'hasAttachment',
  'header',
  ...Object.keys(TEXT_CONDITIONS),
])
const IMMUTABLE_SORT = new Set(['receivedAt', 'size', 'from', 'to', 'subject', 'sentAt'])

function immutable(filter: Filter | null, sort: unknown): boolean {
  const conditions = (f: Filter): boolean =>
    'operator' in f ? (f.conditions as Filter[]).every(conditions) : Object.keys(f).every((k) => IMMUTABLE.has(k))
  const sorts = Array.isArray(sort) ? sort : []
  return (!filter || conditions(filter)) && sorts.every((s) => IMMUTABLE_SORT.has((s as Filter).property as string))
}

const THREAD_KEYWORDS = ['allInThreadHaveKeyword', 'someInThreadHaveKeyword', 'noneInThreadHaveKeyword']

/** Whether an email's match or sort position depends on the other emails of its thread. */
function threadWide(filter: Filter | null, sort: unknown): boolean {
  const conditions = (f: Filter): boolean =>
    'operator' in f ? (f.conditions as Filter[]).some(conditions) : THREAD_KEYWORDS.some((k) => k in f)
  const sorts = Array.isArray(sort) ? sort : []
  return (
    (!!filter && conditions(filter)) || sorts.some((s) => THREAD_KEYWORDS.includes((s as Filter).property as string))
  )
}

function usesAttachment(filter: Filter): boolean {
  if ('operator' in filter) return ((filter.conditions as Filter[]) ?? []).some(usesAttachment)
  return 'hasAttachment' in filter
}

export interface Evaluated {
  readonly ids: EmailRec[]
  readonly total: number
}

/**
 * Evaluates `Email/query` filter and sort over the account view. Text conditions go to the store's search (the
 * SearchIndex candidates, verified against the stored text: 08 §6.3) once each; the rest is evaluated here.
 */
export async function evaluate(account: JmapAccount, args: Args, ctx: MethodContext): Promise<EmailRec[]> {
  const view = account.view
  const filter = optObject(args, 'filter')
  const textHits = new Map<string, Set<MessageId>>()
  if (filter) {
    validate(filter)
    for (const [k, q] of textQueries(filter)) {
      const hits = new Set<MessageId>()
      for (const { mailbox, uids } of await account.store.searchAccount(null, q, ctx.signal))
        for (const uid of uidsOf(uids)) {
          const id = view.byCopy.get(`${mailbox}\u0000${uid}`)
          if (id) hits.add(id)
        }
      textHits.set(k, hits)
    }
  }
  const attachment = account.attachments
  if (filter && usesAttachment(filter)) {
    const missing = [...view.emails.values()].filter((r) => !attachment.has(r.id))
    for (const [id, index] of await indexes(account, missing, ctx)) attachment.set(id, index.hasAttachment)
  }
  const threadHas = (rec: EmailRec, keyword: string, all: boolean) => {
    const flag = flagOf(keyword)
    const members = view.threadEmails(rec.threadId)
    const has = (r: EmailRec) => r.copies.some((c) => hasFlag(c.flags, flag))
    return all ? members.every(has) : members.some(has)
  }
  const matches = (rec: EmailRec, f: Filter): boolean => {
    if ('operator' in f) {
      const conds = f.conditions as Filter[]
      if (f.operator === 'AND') return conds.every((c) => matches(rec, c))
      if (f.operator === 'OR') return conds.some((c) => matches(rec, c))
      return !conds.some((c) => matches(rec, c))
    }
    for (const [k, v] of Object.entries(f)) {
      const has = (flag: string) => rec.copies.some((c) => hasFlag(c.flags, flagOf(flag)))
      const ok = (() => {
        switch (k) {
          case 'inMailbox':
            return rec.copies.some((c) => c.mailbox === v)
          case 'inMailboxOtherThan':
            return rec.copies.some((c) => !(v as string[]).includes(c.mailbox))
          case 'before':
            return rec.receivedAt < utc(v, k)
          case 'after':
            return rec.receivedAt >= utc(v, k)
          case 'minSize':
            return rec.size >= (v as number)
          case 'maxSize':
            return rec.size < (v as number)
          case 'allInThreadHaveKeyword':
            return threadHas(rec, v as string, true)
          case 'someInThreadHaveKeyword':
            return threadHas(rec, v as string, false)
          case 'noneInThreadHaveKeyword':
            return !threadHas(rec, v as string, false)
          case 'hasKeyword':
            return has(v as string)
          case 'notKeyword':
            return !has(v as string)
          case 'hasAttachment':
            return (attachment.get(rec.id) ?? false) === v
          default:
            return textHits.get(JSON.stringify([k, v]))?.has(rec.id) ?? false
        }
      })()
      if (!ok) return false
    }
    return true
  }
  const recs = [...view.emails.values()].filter((r) => !filter || matches(r, filter))
  return recs.toSorted(comparator(account, args.sort))
}

function validate(f: Filter): void {
  if ('operator' in f) {
    if (!['AND', 'OR', 'NOT'].includes(f.operator as string))
      throw new MethodError('unsupportedFilter', `operator ${String(f.operator)}`)
    if (!Array.isArray(f.conditions) || !f.conditions.every(isObject))
      throw new MethodError('invalidArguments', 'conditions must be a list of filters')
    for (const c of f.conditions as Filter[]) validate(c)
    return
  }
  for (const [k, v] of Object.entries(f)) {
    if (!CONDITIONS.has(k)) throw new MethodError('unsupportedFilter', `unknown condition ${k}`)
    if ((k === 'minSize' || k === 'maxSize') && (!Number.isSafeInteger(v) || (v as number) < 0))
      throw new MethodError('invalidArguments', `${k} must be an UnsignedInt`)
    if (k === 'inMailboxOtherThan' && (!Array.isArray(v) || !v.every((x) => typeof x === 'string')))
      throw new MethodError('invalidArguments', `${k} must be a list of ids`)
    if (k === 'hasAttachment' && typeof v !== 'boolean')
      throw new MethodError('invalidArguments', `${k} must be a boolean`)
    if ((k === 'inMailbox' || k.endsWith('Keyword')) && typeof v !== 'string')
      throw new MethodError('invalidArguments', `${k} must be a string`)
    if (k === 'before' || k === 'after') utc(v, k)
  }
}

function comparator(account: JmapAccount, sort: unknown) {
  const view = account.view
  const list = sort === undefined || sort === null ? [{ property: 'receivedAt', isAscending: false }] : sort
  if (!Array.isArray(list)) throw new MethodError('invalidArguments', 'sort must be a list')
  const keys = list.map((s) => {
    if (!isObject(s) || typeof s.property !== 'string') throw new MethodError('invalidArguments', 'bad sort')
    if (s.collation !== undefined && !COLLATIONS.includes(s.collation as string))
      throw new MethodError('unsupportedSort', `collation ${String(s.collation)}`)
    const keyword = typeof s.keyword === 'string' ? flagOf(s.keyword) : null
    const value = ((): ((r: EmailRec) => number | string) => {
      switch (s.property) {
        case 'receivedAt':
          return (r) => r.receivedAt
        case 'size':
          return (r) => r.size
        case 'sentAt':
          return (r) => r.sort.date
        case 'from':
          return (r) => r.sort.displayFrom
        case 'to':
          return (r) => r.sort.displayTo
        case 'subject':
          return (r) => r.sort.subject
        case 'hasKeyword':
        case 'allInThreadHaveKeyword':
        case 'someInThreadHaveKeyword': {
          if (keyword === null) throw new MethodError('invalidArguments', `${s.property} needs a keyword`)
          const has = (r: EmailRec) => r.copies.some((c) => hasFlag(c.flags, keyword))
          if (s.property === 'hasKeyword') return (r) => (has(r) ? 1 : 0)
          const all = s.property === 'allInThreadHaveKeyword'
          return (r) => {
            const members = view.threadEmails(r.threadId)
            return (all ? members.every(has) : members.some(has)) ? 1 : 0
          }
        }
        default:
          throw new MethodError('unsupportedSort', `cannot sort by ${s.property}`)
      }
    })()
    return { value, asc: s.isAscending !== false }
  })
  return (a: EmailRec, b: EmailRec) => {
    for (const { value, asc } of keys) {
      const x = value(a)
      const y = value(b)
      if (x !== y) return (x < y ? -1 : 1) * (asc ? 1 : -1)
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  }
}

function collapse(recs: readonly EmailRec[]): EmailRec[] {
  const seen = new Set<ThreadId>()
  return recs.filter((r) => {
    if (seen.has(r.threadId)) return false
    seen.add(r.threadId)
    return true
  })
}

export function queryMethods(resolve: AccountResolver) {
  const synced = async (ctx: MethodContext, args: Args) => {
    const account = await resolve(ctx, str(args, 'accountId'))
    await account.view.sync(ctx.signal)
    return account
  }

  async function results(account: JmapAccount, args: Args, ctx: MethodContext) {
    const all = await evaluate(account, args, ctx)
    return optBool(args, 'collapseThreads', false) ? collapse(all) : all
  }

  async function query(args: Args, ctx: MethodContext) {
    const account = await synced(ctx, args)
    const recs = await results(account, args, ctx)
    let position = optInt(args, 'position') ?? 0
    const anchor = optStr(args, 'anchor')
    const requested = optUint(args, 'limit')
    const limit = Math.min(requested ?? MAX_QUERY_LIMIT, MAX_QUERY_LIMIT)
    if (anchor !== null) {
      const at = recs.findIndex((r) => r.id === anchor)
      if (at < 0) throw new MethodError('anchorNotFound')
      position = Math.max(0, at + (optInt(args, 'anchorOffset') ?? 0))
    } else if (position < 0) position = Math.max(0, recs.length + position)
    return {
      accountId: account.id,
      queryState: String(account.view.states.Email),
      canCalculateChanges: true,
      position,
      ids: recs.slice(position, position + limit).map((r) => r.id),
      ...(optBool(args, 'calculateTotal', false) ? { total: recs.length } : {}),
      ...(requested === limit ? {} : { limit }),
    }
  }

  /**
   * RFC 8620 §5.6. Every email changed since the old state is reported removed; those in the new results are added
   * back at their index. With collapseThreads or a thread keyword condition the rule covers every email of a changed
   * thread.
   */
  async function queryChanges(args: Args, ctx: MethodContext) {
    const account = await synced(ctx, args)
    const sinceRaw = str(args, 'sinceQueryState')
    const since = /^(0|[1-9]\d{0,18})$/.test(sinceRaw) ? BigInt(sinceRaw) : null
    const max = optUint(args, 'maxChanges')
    const emails = await account.view.changes('Email', since, null, ctx.signal)
    const changed = new Set([...emails.created, ...emails.updated, ...emails.destroyed])
    const recs = await results(account, args, ctx)
    const removed = new Set([...emails.updated, ...emails.destroyed])
    const threads = new Set<ThreadId>()
    if (optBool(args, 'collapseThreads', false) || threadWide(optObject(args, 'filter'), args.sort)) {
      const t = await account.view.changes('Thread', since, null, ctx.signal)
      for (const id of [...t.updated, ...t.destroyed, ...t.created]) threads.add(id as ThreadId)
      for (const id of changed) {
        const rec = account.view.emails.get(id as MessageId)
        if (rec) threads.add(rec.threadId)
      }
      for (const thread of threads) for (const id of account.view.threads.get(thread) ?? []) removed.add(id)
    }
    const upToId = immutable(optObject(args, 'filter'), args.sort) ? optStr(args, 'upToId') : null
    const added: { id: string; index: number }[] = []
    for (const [index, rec] of recs.entries()) {
      if (changed.has(rec.id) || threads.has(rec.threadId)) added.push({ id: rec.id, index })
      if (rec.id === upToId) break
    }
    if (max !== null && removed.size + added.length > max) throw new MethodError('tooManyChanges')
    return {
      accountId: account.id,
      oldQueryState: sinceRaw,
      newQueryState: String(account.view.states.Email),
      removed: [...removed],
      added,
      ...(optBool(args, 'calculateTotal', false) ? { total: recs.length } : {}),
    }
  }

  return { query, queryChanges, results }
}
