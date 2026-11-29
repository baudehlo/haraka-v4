import { randomUUID } from 'node:crypto'
import { type Args, isObject, optBool, optInt, optObject, optStr, optStrList, optUint, str } from './args.ts'
import { JmapAccount, newObjectId, type StoredObject } from './account.ts'
import { resolveBlob } from './blob.ts'
import type { MethodContext, MethodSpec } from './dispatch.ts'
import { invalidProperties, MethodError, SetError } from './errors.ts'
import { utcDate } from './mail/headers.ts'
import { objectChanges, objectGet, visible } from './objects.ts'
import { CAP } from './protocol.ts'
import {
  type AccountResolver,
  applyPatch,
  checkState,
  patchedProperties,
  pick,
  SetResult,
  setArgs,
} from './standard.ts'

export const ADDRESS_BOOK_PROPERTIES = [
  'id',
  'name',
  'description',
  'sortOrder',
  'isDefault',
  'isSubscribed',
  'shareWith',
  'myRights',
]

const OWNER_RIGHTS = { mayRead: true, mayWrite: true, mayShare: false, mayDelete: true }

/** RFC 9610 §2: one default AddressBook the first time the account is read. */
function seedBooks(): Map<string, Record<string, unknown>> {
  return new Map([[newObjectId('b'), book({ name: 'Personal' }, true)]])
}

function book(o: Readonly<Record<string, unknown>>, isDefault: boolean): Record<string, unknown> {
  const bad: string[] = []
  if (typeof o.name !== 'string' || !o.name || Buffer.byteLength(o.name) > 255) bad.push('name')
  if (o.description !== undefined && o.description !== null && typeof o.description !== 'string')
    bad.push('description')
  const sortOrder = o.sortOrder ?? 0
  if (!Number.isSafeInteger(sortOrder) || (sortOrder as number) < 0 || (sortOrder as number) >= 2 ** 31)
    bad.push('sortOrder')
  if (o.isSubscribed !== undefined && typeof o.isSubscribed !== 'boolean') bad.push('isSubscribed')
  // RFC 9670 sharing is not supported: shareWith stays null
  if (o.shareWith !== undefined && o.shareWith !== null) bad.push('shareWith')
  for (const k of Object.keys(o)) if (!ADDRESS_BOOK_PROPERTIES.includes(k)) bad.push(k)
  if (bad.length) throw invalidProperties(bad)
  return {
    name: o.name,
    description: o.description ?? null,
    sortOrder,
    isDefault,
    isSubscribed: o.isSubscribed ?? true,
    shareWith: null,
    myRights: OWNER_RIGHTS,
  }
}

/** The JSContact Card properties checked here (RFC 9553 §2); others are kept as the client sent them. */
const CARD_KINDS = ['individual', 'group', 'org', 'location', 'device', 'application']

const isStringMap = (v: unknown, value: (x: unknown) => boolean) => isObject(v) && Object.values(v).every(value)

/**
 * A JSContact Card for storage (RFC 9553): `@type` Card, `version` 1.0, a `uid` (a `urn:uuid:` one when absent),
 * `created` kept, `updated` set to now. Structure is checked for the properties JMAP filters and sorts on.
 */
export function card(
  o: Readonly<Record<string, unknown>>,
  now: number,
  previous?: StoredObject,
): Record<string, unknown> {
  const bad: string[] = []
  if (o['@type'] !== undefined && o['@type'] !== 'Card') bad.push('@type')
  if (o.version !== undefined && o.version !== '1.0') bad.push('version')
  if (o.uid !== undefined && (typeof o.uid !== 'string' || !o.uid)) bad.push('uid')
  if (o.kind !== undefined && !CARD_KINDS.includes(o.kind as string) && !/^[a-z0-9-]+:/.test(String(o.kind)))
    bad.push('kind')
  if (o.members !== undefined && !isStringMap(o.members, (x) => x === true)) bad.push('members')
  if (
    o.name !== undefined &&
    (!isObject(o.name) || (o.name.components !== undefined && !Array.isArray(o.name.components)))
  )
    bad.push('name')
  if (o.emails !== undefined && !isStringMap(o.emails, (e) => isObject(e) && typeof e.address === 'string'))
    bad.push('emails')
  if (o.phones !== undefined && !isStringMap(o.phones, (p) => isObject(p) && typeof p.number === 'string'))
    bad.push('phones')
  for (const k of ['nicknames', 'organizations', 'addresses', 'notes', 'onlineServices', 'media'])
    if (o[k] !== undefined && !isStringMap(o[k], isObject)) bad.push(k)
  if (bad.length) throw invalidProperties(bad)
  const stamp = utcDate(now)
  return {
    ...o,
    '@type': 'Card',
    version: '1.0',
    uid: o.uid ?? previous?.uid ?? `urn:uuid:${randomUUID()}`,
    created: previous?.created ?? o.created ?? stamp,
    updated: stamp,
  }
}

const text = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : '')
const values = (v: unknown): Record<string, unknown>[] =>
  isObject(v) ? (Object.values(v) as Record<string, unknown>[]) : []

/** RFC 9610 §3.3.1 terms: phrases in quotes, otherwise whitespace-separated tokens that must all occur. */
export function terms(query: string): string[] {
  const out: string[] = []
  for (const m of query.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(\S+)/g))
    out.push((m[1] ?? m[2] ?? m[3] ?? '').replace(/\\(["'\\])/g, '$1').toLowerCase())
  return out.filter(Boolean)
}

const components = (name: unknown, kind?: string) =>
  (isObject(name) && Array.isArray(name.components) ? (name.components as Record<string, unknown>[]) : []).filter(
    (c) => kind === undefined || c.kind === kind,
  )

/** The searchable text of each RFC 9610 §3.3.1 string condition. */
function fields(c: Readonly<Record<string, unknown>>): Record<string, string[]> {
  const name = [...components(c.name).map((x) => text(x.value)), text(isObject(c.name) ? c.name.full : '')]
  const out: Record<string, string[]> = {
    name,
    'name/given': components(c.name, 'given').map((x) => text(x.value)),
    'name/surname': components(c.name, 'surname').map((x) => text(x.value)),
    'name/surname2': components(c.name, 'surname2').map((x) => text(x.value)),
    nickname: values(c.nicknames).map((x) => text(x.name)),
    organization: values(c.organizations).map((x) => text(x.name)),
    email: values(c.emails).flatMap((x) => [text(x.address), text(x.label)]),
    phone: values(c.phones).flatMap((x) => [text(x.number), text(x.label)]),
    onlineService: values(c.onlineServices).flatMap((x) => [text(x.service), text(x.uri), text(x.user), text(x.label)]),
    address: values(c.addresses).flatMap((x) => [...components(x).map((y) => text(y.value)), text(x.full)]),
    note: values(c.notes).map((x) => text(x.note)),
  }
  out.text = Object.values(out).flat()
  return out
}

const STRING_CONDITIONS = [
  'text',
  'name',
  'name/given',
  'name/surname',
  'name/surname2',
  'nickname',
  'organization',
  'email',
  'phone',
  'onlineService',
  'address',
  'note',
]
const CONDITIONS = new Set([
  'inAddressBook',
  'uid',
  'hasMember',
  'kind',
  'createdBefore',
  'createdAfter',
  'updatedBefore',
  'updatedAfter',
  ...STRING_CONDITIONS,
])

function matches(c: StoredObject, f: Readonly<Record<string, unknown>>): boolean {
  if ('operator' in f) {
    const conds = f.conditions as Record<string, unknown>[]
    if (f.operator === 'AND') return conds.every((x) => matches(c, x))
    if (f.operator === 'OR') return conds.some((x) => matches(c, x))
    return !conds.some((x) => matches(c, x))
  }
  const f2 = fields(c)
  for (const [k, v] of Object.entries(f)) {
    const ok = (() => {
      switch (k) {
        case 'inAddressBook':
          return isObject(c.addressBookIds) && c.addressBookIds[v as string] === true
        case 'uid':
          return c.uid === v
        case 'hasMember':
          return isObject(c.members) && c.members[v as string] === true
        case 'kind':
          return (c.kind ?? 'individual') === v
        case 'createdBefore':
          return String(c.created) < String(v)
        case 'createdAfter':
          return String(c.created) >= String(v)
        case 'updatedBefore':
          return String(c.updated) < String(v)
        case 'updatedAfter':
          return String(c.updated) >= String(v)
        default: {
          const haystack = f2[k] as string[]
          return terms(String(v)).every((t) => haystack.some((h) => h.includes(t)))
        }
      }
    })()
    if (!ok) return false
  }
  return true
}

function validate(f: Readonly<Record<string, unknown>>): void {
  if ('operator' in f) {
    if (!['AND', 'OR', 'NOT'].includes(f.operator as string))
      throw new MethodError('unsupportedFilter', `operator ${String(f.operator)}`)
    if (!Array.isArray(f.conditions) || !f.conditions.every(isObject))
      throw new MethodError('invalidArguments', 'conditions must be a list of filters')
    for (const c of f.conditions as Record<string, unknown>[]) validate(c)
    return
  }
  for (const [k, v] of Object.entries(f)) {
    if (!CONDITIONS.has(k)) throw new MethodError('unsupportedFilter', `unknown condition ${k}`)
    if (typeof v !== 'string') throw new MethodError('invalidArguments', `${k} must be a string`)
  }
}

const SORTS = ['created', 'updated', 'name/given', 'name/surname', 'name/surname2']

function sortValue(c: StoredObject, property: string): string {
  if (property === 'created' || property === 'updated') return String(c[property] ?? '')
  return text(components(c.name, property.slice(5))[0]?.value)
}

/**
 * Fastmail-style "Autosaved" address book: recipients the user sends to become cards there unless some card already
 * has the address, so compose autocomplete finds them. The book is created on first use and is not the default.
 */
export async function autosaveRecipients(
  account: JmapAccount,
  recipients: readonly { readonly name: string | null; readonly email: string }[],
  signal?: AbortSignal,
): Promise<void> {
  const known = new Set([...(await account.live('ContactCard', signal)).values()].flatMap((c) => fields(c).email))
  const fresh = new Map<string, string | null>()
  for (const r of recipients) {
    const email = r.email.toLowerCase()
    if (!known.has(email) && !fresh.has(email)) fresh.set(email, r.name)
  }
  if (!fresh.size) return
  let book = [...(await account.live('AddressBook', signal)).values()].find((b) => b.name === 'Autosaved')
  if (!book) {
    const id = newObjectId('b')
    const written = await account.updateObjects(
      'AddressBook',
      () => new Map([[id, { name: 'Autosaved', sortOrder: 1, ...bookDefaults }]]),
      signal,
    )
    book = written.get(id) as StoredObject
  }
  const bookId = book.id
  const now = account.now()
  await account.updateObjects(
    'ContactCard',
    () =>
      new Map(
        [...fresh].map(([email, name]) => [
          newObjectId('c'),
          {
            ...card({ ...(name ? { name: { full: name } } : {}), emails: { e1: { address: email } } }, now),
            addressBookIds: { [bookId]: true },
          },
        ]),
      ),
    signal,
  )
}

const bookDefaults = {
  description: null,
  isDefault: false,
  isSubscribed: true,
  shareWith: null,
  myRights: OWNER_RIGHTS,
}

export function contactMethods(resolve: AccountResolver): [string, MethodSpec][] {
  const books = async (account: JmapAccount, ctx: MethodContext) => {
    let live = await account.live('AddressBook', ctx.signal)
    if (!live.size) {
      await account.updateObjects('AddressBook', (l) => (l.size ? new Map() : seedBooks()), ctx.signal)
      live = await account.live('AddressBook', ctx.signal)
    }
    return live
  }

  async function bookSet(args: Args, ctx: MethodContext) {
    const { account, ifInState, create, update, destroy } = await setArgs(args, ctx, resolve)
    await books(account, ctx)
    const oldState = JmapAccount.state(await account.objects('AddressBook', ctx.signal))
    checkState(ifInState, oldState)
    const result = new SetResult()
    const removeContents = optBool(args, 'onDestroyRemoveContents', false)
    const cards = await account.live('ContactCard', ctx.signal)
    const created = new Map<string, string>()
    const emptied: string[] = []
    await account.updateObjects(
      'AddressBook',
      async (live) => {
        const out = new Map<string, Record<string, unknown> | null>()
        for (const [cid, obj] of Object.entries(create))
          await result.each('create', cid, ctx, async () => {
            for (const p of ['id', 'isDefault', 'myRights']) if (p in obj) throw invalidProperties([p], 'server-set')
            const id = newObjectId('b')
            const value = book(obj, false)
            out.set(id, value)
            created.set(cid, id)
            ctx.createdIds.set(cid, id)
            result.created[cid] = {
              id,
              description: value.description,
              sortOrder: value.sortOrder,
              isDefault: false,
              isSubscribed: value.isSubscribed,
              shareWith: null,
              myRights: OWNER_RIGHTS,
            }
          })
        for (const [rawId, patch] of Object.entries(update))
          await result.each('update', rawId, ctx, async () => {
            const id = ctx.resolveId(rawId)
            const current = live.get(id)
            if (!current) throw new SetError('notFound')
            const ro = patchedProperties(patch).filter((p) => ['id', 'isDefault', 'myRights'].includes(p))
            if (ro.length) throw invalidProperties(ro, 'server-set')
            const { id: _id, ...rest } = applyPatch(visible(current), patch)
            out.set(id, book(rest, current.isDefault === true))
            result.updated[rawId] = null
          })
        for (const rawId of destroy)
          await result.each('destroy', rawId, ctx, async () => {
            const id = ctx.resolveId(rawId)
            const current = live.get(id)
            if (!current) throw new SetError('notFound')
            if (current.isDefault) throw new SetError('forbidden', 'the default address book cannot be destroyed')
            const inside = [...cards.values()].some((c) => isObject(c.addressBookIds) && c.addressBookIds[id])
            if (inside && !removeContents) throw new SetError('addressBookHasContents')
            out.set(id, null)
            emptied.push(id)
            result.destroyed.push(rawId)
          })
        const makeDefault = optStr(args, 'onSuccessSetIsDefault')
        const failed =
          Object.keys(result.notCreated).length +
          Object.keys(result.notUpdated).length +
          Object.keys(result.notDestroyed).length
        const target = makeDefault === null ? null : ctx.resolveId(makeDefault)
        const next = target === null ? undefined : (out.get(target) ?? live.get(target))
        if (!failed && next && target !== null && next.isDefault !== true) {
          for (const [id, b] of live)
            if (b.isDefault && out.get(id) !== null) {
              const { id: _i, ...rest } = visible((out.get(id) as StoredObject | undefined) ?? b)
              out.set(id, { ...rest, isDefault: false })
              if (!Object.hasOwn(result.created, id))
                result.updated[id] = { ...(result.updated[id] ?? {}), isDefault: false }
            }
          const { id: _i, ...rest } = next as Record<string, unknown>
          out.set(target, { ...rest, isDefault: true })
          const cid = [...created].find(([, v]) => v === target)?.[0]
          if (cid) (result.created[cid] as Record<string, unknown>).isDefault = true
          else result.updated[target] = { ...(result.updated[target] ?? {}), isDefault: true }
        }
        return out
      },
      ctx.signal,
    )
    if (emptied.length) {
      await account.updateObjects(
        'ContactCard',
        (live) => {
          const out = new Map<string, Record<string, unknown> | null>()
          for (const c of live.values()) {
            const ids = { ...(c.addressBookIds as Record<string, true>) }
            if (!emptied.some((b) => ids[b])) continue
            for (const b of emptied) delete ids[b]
            const { id: _i, ...rest } = visible(c)
            out.set(c.id, Object.keys(ids).length ? { ...rest, addressBookIds: ids } : null)
          }
          return out
        },
        ctx.signal,
      )
    }
    return result.toJSON(account.id, oldState, JmapAccount.state(await account.objects('AddressBook', ctx.signal)))
  }

  const bookIdsArg = (v: unknown, live: ReadonlyMap<string, StoredObject>, ctx: MethodContext) => {
    if (!isObject(v) || !Object.values(v).every((x) => x === true)) throw invalidProperties(['addressBookIds'])
    const ids = Object.keys(v).map((id) => ctx.resolveId(id))
    if (!ids.length || ids.some((id) => !live.has(id)))
      throw invalidProperties(['addressBookIds'], 'a card belongs to at least one existing address book')
    return Object.fromEntries(ids.map((id) => [id, true]))
  }

  async function checkMedia(account: JmapAccount, c: Readonly<Record<string, unknown>>, ctx: MethodContext) {
    for (const m of values(c.media)) {
      if (typeof m.blobId !== 'string') continue
      const blob = await resolveBlob(account, ctx.resolveId(m.blobId), ctx)
      if (!blob) throw new SetError('blobNotFound', `blob ${m.blobId} not found`, { notFound: [m.blobId] })
      if (m.kind === 'photo' && !blob.type.startsWith('image/'))
        throw invalidProperties(['media'], 'a photo must be an image')
    }
  }

  async function cardSet(args: Args, ctx: MethodContext) {
    const { account, ifInState, create, update, destroy } = await setArgs(args, ctx, resolve)
    await account.view.sync(ctx.signal)
    const bookList = await books(account, ctx)
    const oldState = JmapAccount.state(await account.objects('ContactCard', ctx.signal))
    checkState(ifInState, oldState)
    const result = new SetResult()
    const now = account.now()
    await account.updateObjects(
      'ContactCard',
      async (live) => {
        const out = new Map<string, Record<string, unknown> | null>()
        const uids = new Map([...live.values()].map((c) => [c.uid as string, c.id]))
        for (const [cid, obj] of Object.entries(create))
          await result.each('create', cid, ctx, async () => {
            if ('id' in obj) throw invalidProperties(['id'], 'server-set')
            const addressBookIds = bookIdsArg(obj.addressBookIds, bookList, ctx)
            await checkMedia(account, obj, ctx)
            const value: Record<string, unknown> = { ...card(obj, now), addressBookIds }
            if (uids.has(value.uid as string))
              throw new SetError('alreadyExists', 'a card with this uid exists', {
                existingId: uids.get(value.uid as string),
              })
            const id = newObjectId('c')
            uids.set(value.uid as string, id)
            out.set(id, value)
            ctx.createdIds.set(cid, id)
            result.created[cid] = { id, uid: value.uid, created: value.created, updated: value.updated }
          })
        for (const [rawId, patch] of Object.entries(update))
          await result.each('update', rawId, ctx, async () => {
            const id = ctx.resolveId(rawId)
            const current = live.get(id)
            if (!current) throw new SetError('notFound')
            if ('id' in patch) throw invalidProperties(['id'], 'immutable')
            const { id: _id, ...next } = applyPatch(visible(current), patch)
            if (next.uid !== current.uid) throw invalidProperties(['uid'], 'immutable')
            const addressBookIds = bookIdsArg(next.addressBookIds, bookList, ctx)
            await checkMedia(account, next, ctx)
            const value: Record<string, unknown> = { ...card(next, now, current), addressBookIds }
            out.set(id, value)
            result.updated[rawId] = { updated: value.updated }
          })
        for (const rawId of destroy)
          await result.each('destroy', rawId, ctx, async () => {
            const id = ctx.resolveId(rawId)
            if (!live.has(id)) throw new SetError('notFound')
            out.set(id, null)
            result.destroyed.push(rawId)
          })
        return out
      },
      ctx.signal,
    )
    return result.toJSON(account.id, oldState, JmapAccount.state(await account.objects('ContactCard', ctx.signal)))
  }

  async function results(account: JmapAccount, args: Args, ctx: MethodContext) {
    const filter = optObject(args, 'filter')
    if (filter) validate(filter)
    const sort = (args.sort ?? [{ property: 'updated', isAscending: false }]) as unknown
    if (!Array.isArray(sort)) throw new MethodError('invalidArguments', 'sort must be a list')
    for (const s of sort as Record<string, unknown>[])
      if (!isObject(s) || !SORTS.includes(s.property as string))
        throw new MethodError('unsupportedSort', `cannot sort by ${String((s as Record<string, unknown>)?.property)}`)
    return [...(await account.live('ContactCard', ctx.signal)).values()]
      .filter((c) => !filter || matches(c, filter))
      .toSorted((a, b) => {
        for (const s of sort as { property: string; isAscending?: boolean }[]) {
          const x = sortValue(a, s.property)
          const y = sortValue(b, s.property)
          if (x !== y) return (x < y ? -1 : 1) * (s.isAscending === false ? -1 : 1)
        }
        return a.id < b.id ? -1 : 1
      })
  }

  async function query(args: Args, ctx: MethodContext) {
    const account = await resolve(ctx, str(args, 'accountId'))
    const all = await results(account, args, ctx)
    let position = optInt(args, 'position') ?? 0
    const anchor = optStr(args, 'anchor')
    if (anchor !== null) {
      const at = all.findIndex((c) => c.id === anchor)
      if (at < 0) throw new MethodError('anchorNotFound')
      position = Math.max(0, at + (optInt(args, 'anchorOffset') ?? 0))
    } else if (position < 0) position = Math.max(0, all.length + position)
    const limit = optUint(args, 'limit') ?? all.length
    return {
      accountId: account.id,
      queryState: JmapAccount.state(await account.objects('ContactCard', ctx.signal)),
      canCalculateChanges: true,
      position,
      ids: all.slice(position, position + limit).map((c) => c.id),
      ...(optBool(args, 'calculateTotal', false) ? { total: all.length } : {}),
    }
  }

  async function queryChanges(args: Args, ctx: MethodContext) {
    const account = await resolve(ctx, str(args, 'accountId'))
    const since = Number(str(args, 'sinceQueryState'))
    if (!Number.isSafeInteger(since) || since < 0) throw new MethodError('cannotCalculateChanges')
    const ch = await account.objectChanges('ContactCard', since, null, ctx.signal)
    const max = optUint(args, 'maxChanges')
    const changed = new Set([...ch.created, ...ch.updated, ...ch.destroyed])
    const all = await results(account, args, ctx)
    const added = all.flatMap((c, index) => (changed.has(c.id) ? [{ id: c.id, index }] : []))
    const removed = [...ch.updated, ...ch.destroyed]
    if (max !== null && removed.length + added.length > max) throw new MethodError('tooManyChanges')
    return {
      accountId: account.id,
      oldQueryState: String(since),
      newQueryState: ch.newState,
      removed,
      added,
      ...(optBool(args, 'calculateTotal', false) ? { total: all.length } : {}),
    }
  }

  async function copy(args: Args, ctx: MethodContext): Promise<Record<string, unknown>> {
    const accountId = str(args, 'accountId')
    const fromId = str(args, 'fromAccountId')
    if (fromId === accountId) throw new MethodError('invalidArguments', 'fromAccountId must differ from accountId')
    await resolve(ctx, fromId).catch((err) => {
      throw err instanceof MethodError && err.type === 'accountNotFound' ? new MethodError('fromAccountNotFound') : err
    })
    // with one account per user (J1) a second account is never reachable here
    throw new MethodError('accountNotFound')
  }

  /** JSContact properties are open-ended, so `properties` picks any name; `ids: null` is allowed up to the get limit. */
  async function cardGet(args: Args, ctx: MethodContext) {
    const account = await resolve(ctx, str(args, 'accountId'))
    const all = await account.objects('ContactCard', ctx.signal)
    const live = [...all.values()].filter((o) => !o.destroyed)
    const ids = optStrList(args, 'ids')?.map((id) => ctx.resolveId(id)) ?? live.map((o) => o.id)
    if (ids.length > ctx.limits.maxObjectsInGet) throw new MethodError('requestTooLarge')
    const properties = optStrList(args, 'properties')
    const list: Record<string, unknown>[] = []
    const notFound: string[] = []
    for (const id of ids) {
      const o = all.get(id)
      if (!o || o.destroyed) notFound.push(id)
      else list.push(pick(visible(o), properties))
    }
    return { accountId: account.id, state: JmapAccount.state(all), list, notFound }
  }

  const getBooks = objectGet('AddressBook', resolve, ADDRESS_BOOK_PROPERTIES, () => seedBooks())
  return [
    ['AddressBook/get', { capability: CAP.contacts, handler: getBooks }],
    ['AddressBook/changes', { capability: CAP.contacts, handler: objectChanges('AddressBook', resolve) }],
    ['AddressBook/set', { capability: CAP.contacts, handler: bookSet }],
    ['ContactCard/get', { capability: CAP.contacts, handler: cardGet }],
    ['ContactCard/changes', { capability: CAP.contacts, handler: objectChanges('ContactCard', resolve) }],
    ['ContactCard/query', { capability: CAP.contacts, handler: query }],
    ['ContactCard/queryChanges', { capability: CAP.contacts, handler: queryChanges }],
    ['ContactCard/set', { capability: CAP.contacts, handler: cardSet }],
    ['ContactCard/copy', { capability: CAP.contacts, handler: copy }],
  ]
}
