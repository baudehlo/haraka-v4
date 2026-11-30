import type { Cancellable, Rights } from '@haraka/core'
import { hasAnyRight, hasRights, KNOWN_RIGHTS, normalizeRights, SUPPORTED_RIGHTS } from '@haraka/core'
import {
  type Collection,
  type CollectionId,
  type CollectionKind,
  type CollectionPatch,
  type FreeBusyType,
  GroupwareError,
  type GroupwareStore,
  type ParsedObject,
  type SyncToken,
} from '@haraka/groupware'
import { toChangeBeacon } from '../groupware/service.ts'
import type { AclEntry } from '../model.ts'
import {
  type AccountSharingDriver,
  type GroupwareView,
  PER_USER_COLLECTION_FIELDS,
  type PerUserCollection,
  type VisibleCollection,
} from './contract.ts'
import { type Ctx, type GrantTarget, onCollection, type Refusals, type SharingCore } from './core.ts'

export const groupwareRefusals: Refusals = {
  hidden: (what) => new GroupwareError('GW_NO_COLLECTION', `${what} does not exist`),
  denied: (what) => new GroupwareError('GW_NO_PERMISSION', what),
  cannot: (what) => new GroupwareError('GW_FORBIDDEN', what),
  limit: (what) => new GroupwareError('GW_LIMIT', what),
}

/** jmap-calendars §4.3: a sharee's copy starts from the owner's name, colour and zone, unsubscribed. */
const SHAREE_DEFAULTS: PerUserCollection = {
  sortOrder: 0,
  isSubscribed: false,
  isVisible: true,
  includeInAvailability: 'none',
  defaultAlertsWithTime: null,
  defaultAlertsWithoutTime: null,
}

const PER_USER = new Set<string>(PER_USER_COLLECTION_FIELDS)

/** Rights that open another's groupware: known ones, free/busy (`0`) and RSVP as the owner (`1`). */
export const ACCOUNT_OPENS = `${KNOWN_RIGHTS}01`

/** The actor organizes the event: JMAP mayWriteOwn / the `2` right. */
function organizes(parsed: ParsedObject, emails: readonly string[]): boolean {
  if (parsed.kind !== 'calendar' || parsed.index.organizer === null) return false
  const organizer = parsed.index.organizer.replace(/^mailto:/i, '')
  return emails.some((e) => e.toLowerCase() === organizer)
}

/** A collection as a grant target: ACL writes and auto-subscription move its sync token and wake its watchers. */
export function collectionTarget(
  core: SharingCore,
  ctx: Ctx,
  sd: AccountSharingDriver,
  c: Collection,
  acl: readonly AclEntry[],
): GrantTarget {
  const publish = (token: SyncToken) =>
    core.notifier.publish(toChangeBeacon({ account: ctx.account, token, kinds: [c.kind] }))
  return {
    kind: c.kind,
    object: c.id,
    name: c.name,
    acl,
    async write(entry) {
      await publish(await sd.setCollectionAcl(c.id, entry))
    },
    async subscribe(grantee) {
      await publish(await sd.setPerUserCollection(grantee, c.id, { isSubscribed: true }))
    },
  }
}

/** One account's calendars and address books through the actor's rights (docs/s0-share/DESIGN.md §1, §3). */
export function groupwareView(
  core: SharingCore,
  ctx: Ctx,
  inner: GroupwareStore,
  sd: AccountSharingDriver,
): GroupwareView {
  const refuse = groupwareRefusals
  const { isOwner } = ctx
  const principal = ctx.actor.principal
  const shares = async (signal?: Cancellable) => {
    await core.refresh(ctx, signal)
    return (await sd.shares(signal)).shares
  }

  const publish = async (token: SyncToken, kind: CollectionKind) => {
    await core.notifier.publish(toChangeBeacon({ account: ctx.account, token, kinds: [kind] }))
    return token
  }

  const rightsOf = async (c: Collection, signal?: Cancellable): Promise<Rights> => {
    if (isOwner) return SUPPORTED_RIGHTS[c.kind]
    await core.refresh(ctx, signal)
    // the scheduling inbox is account-level: the calendar template opens it (DESIGN §2)
    if (c.role === 'inbox') return core.template('calendar', await shares(signal), ctx)
    return core.rights(c.kind, await sd.collectionAcl(c.id, signal), ctx)
  }

  const need = async (id: CollectionId, letters: Rights, signal?: Cancellable) => {
    const c = await inner.collection(id, signal)
    const rights = await rightsOf(c, signal)
    if (!hasAnyRight(rights, KNOWN_RIGHTS)) throw refuse.hidden(`collection ${id}`)
    if (!hasRights(rights, letters)) throw refuse.denied(`collection ${id} needs ${letters}`)
    return { collection: c, rights }
  }

  const visible = async (
    c: Collection,
    rights: Rights,
    mine: ReadonlyMap<CollectionId, PerUserCollection>,
    signal?: Cancellable,
  ): Promise<VisibleCollection> => {
    const acl = rights.includes('a')
      ? (await sd.collectionAcl(c.id, signal)).map((e) => ({
          identifier: e.identifier,
          rights: normalizeRights(c.kind, e.rights),
        }))
      : null
    if (isOwner) return { ...c, myRights: rights, acl }
    return { ...c, ...SHAREE_DEFAULTS, ...mine.get(c.id), myRights: rights, acl } as VisibleCollection
  }

  const mine = async (signal?: Cancellable) =>
    isOwner ? new Map<CollectionId, PerUserCollection>() : await sd.perUserCollections(principal, signal)

  const target = (c: Collection, acl: readonly AclEntry[]) => collectionTarget(core, ctx, sd, c, acl)

  /** Rule 2 for account-level calls: an actor who knows nothing in the account is told it does not exist. */
  const knows = async (all: Awaited<ReturnType<typeof shares>>, signal?: Cancellable) => {
    for (const kind of ['calendar', 'addressbook'] as const) {
      if (hasAnyRight(core.template(kind, all, ctx), ACCOUNT_OPENS)) return true
      for (const c of await inner.collections(kind, signal))
        if (hasAnyRight(await rightsOf(c, signal), ACCOUNT_OPENS)) return true
    }
    return false
  }

  /** Readable collections among `ids`, by id. */
  const readable = async (ids: readonly CollectionId[], signal?: Cancellable) => {
    const out = new Set<CollectionId>()
    for (const id of new Set(ids)) {
      const c = await inner.collection(id, signal).catch(() => null)
      if (c && (await rightsOf(c, signal)).includes('r')) out.add(id)
    }
    return out
  }

  const view: GroupwareView = {
    account: ctx.account,
    actor: ctx.actor,
    owner: ctx.owner,
    isOwner,
    async collections(kind, signal) {
      const own = await mine(signal)
      const out: VisibleCollection[] = []
      for (const c of await inner.collections(kind, signal)) {
        const rights = await rightsOf(c, signal)
        if (rights.includes('l') || (c.role === 'inbox' && rights.includes('r')))
          out.push(await visible(c, rights, own, signal))
      }
      return out
    },
    async collection(id, signal) {
      const { collection, rights } = await need(id, '', signal)
      return visible(collection, rights, await mine(signal), signal)
    },
    async collectionByName(kind, name, signal) {
      const c = await inner.collectionByName(kind, name, signal)
      if (!c || !hasAnyRight(await rightsOf(c, signal), KNOWN_RIGHTS)) return null
      return view.collection(c.id, signal)
    },
    async createCollection(spec, origin, signal) {
      const all = await shares(signal)
      if (!core.template(spec.kind, all, ctx).includes('k'))
        throw (await knows(all, signal))
          ? refuse.denied(`creating a ${spec.kind} needs k`)
          : refuse.hidden('the account')
      const created = await inner.createCollection(spec, origin, signal)
      let acl: AclEntry[] = []
      for (const s of all) {
        const rights = onCollection(normalizeRights(spec.kind, s.rights[spec.kind] ?? ''))
        if (!rights) continue
        await core.writeEntry(ctx, target(created, acl), s.grantee, rights, false, signal)
        acl = [...acl, { identifier: s.grantee, rights }]
      }
      // a creator holding only the template's `k` gets the collection back, though it may not see it again
      return visible(created, await rightsOf(created, signal), await mine(signal), signal)
    },
    async updateCollection(id, patch, origin, signal) {
      if (isOwner) return inner.updateCollection(id, patch, origin, signal)
      const own: Record<string, unknown> = {}
      const rest: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(patch)) (PER_USER.has(k) ? own : rest)[k] = v
      const { collection } = await need(id, Object.keys(rest).length ? 'x' : 'l', signal)
      if (Object.keys(rest).length) await inner.updateCollection(id, rest as CollectionPatch, origin, signal)
      if (Object.keys(own).length) {
        await publish(await sd.setPerUserCollection(principal, id, own as PerUserCollection, signal), collection.kind)
        if ('isSubscribed' in own) await core.hooks.recount(principal, ctx.account, signal)
      }
      return view.collection(id, signal)
    },
    async deleteCollection(id, origin, signal) {
      const { collection } = await need(id, 'x', signal)
      const token = await inner.deleteCollection(id, origin, signal)
      await core.forgetObject(ctx.account, collection.kind, id, signal)
      return token
    },
    async put(collection, name, bytes, parsed, opts, signal) {
      if (!isOwner) {
        const { rights } = await need(collection, '', signal)
        const [existing] = await first(inner.get(collection, [name], { parsed: true }, signal))
        const emails = ctx.self.emails
        const allowed = existing
          ? rights.includes('w') ||
            (rights.includes('2') && organizes(existing.parsed as ParsedObject, emails) && organizes(parsed, emails))
          : rights.includes('i')
        if (!allowed) throw refuse.denied(`${existing ? 'changing' : 'adding'} ${name} is not allowed`)
      }
      return inner.put(collection, name, bytes, parsed, opts, signal)
    },
    async *get(collection, names, fields, signal) {
      await need(collection, 'r', signal)
      yield* inner.get(collection, names, fields, signal)
    },
    async getById(ids, fields, signal) {
      const found = await inner.getById(ids, fields, signal)
      if (isOwner) return found
      const ok = await readable(
        found.map((o) => o.collection),
        signal,
      )
      return found.filter((o) => ok.has(o.collection))
    },
    async delete(collection, name, precondition, origin, signal) {
      await need(collection, 'te', signal)
      return inner.delete(collection, name, precondition, origin, signal)
    },
    async move(from, name, to, toName, opts, signal) {
      await need(from, 'te', signal)
      await need(to, 'i', signal)
      return inner.move(from, name, to, toName, opts, signal)
    },
    async *query(q, fields, signal) {
      if (isOwner) {
        yield* inner.query(q, fields, signal)
        return
      }
      const scope =
        q.collections ?? (await inner.collections(q.kind, signal)).filter((c) => c.role !== 'inbox').map((c) => c.id)
      const ok = [...(await readable(scope, signal))]
      if (ok.length) yield* inner.query({ ...q, collections: ok }, fields, signal)
    },
    async changesSince(scope, since, limit, signal) {
      if ('collection' in scope) await need(scope.collection, 'r', signal)
      const r = await inner.changesSince(scope, since, limit, signal)
      if (isOwner || r.status === 'expired' || 'collection' in scope) return r
      const known = new Set<CollectionId>()
      for (const c of await inner.collections(scope.kind, signal))
        if (hasAnyRight(await rightsOf(c, signal), KNOWN_RIGHTS)) known.add(c.id)
      const ok = await readable([...new Set(r.objects.map((o) => o.collection))], signal)
      return {
        ...r,
        objects: r.objects.filter((o) => ok.has(o.collection)),
        // SH17: a collection the actor no longer knows reads as removed
        collections: r.collections.map((c) => (known.has(c.id) || c.removed ? c : { ...c, removed: true })),
      }
    },
    token: (signal) => inner.token(signal),
    watch: (listener, signal) => inner.watch(listener, signal),
    async accountRights(kind, signal) {
      return core.template(kind, await shares(signal), ctx)
    },
    async getAcl(collection, signal) {
      const { collection: c } = await need(collection, 'a', signal)
      return (await sd.collectionAcl(collection, signal)).map((e) => ({
        identifier: e.identifier,
        rights: normalizeRights(c.kind, e.rights),
      }))
    },
    async setAcl(collection, entry, _origin, signal) {
      const { collection: c, rights } = await need(collection, 'a', signal)
      await core.grant(ctx, target(c, await sd.collectionAcl(collection, signal)), entry, rights, refuse, signal)
      return inner.token(signal)
    },
    async freeBusy(range, signal) {
      const ids: CollectionId[] = []
      for (const c of await inner.collections('calendar', signal))
        if (c.role !== 'inbox' && c.includeInAvailability !== 'none' && (await rightsOf(c, signal)).includes('0'))
          ids.push(c.id)
      if (!ids.length) return []
      const out: { start: number; end: number; freeBusy: FreeBusyType }[] = []
      const q = { kind: 'calendar', collections: ids, timeRange: range } as const
      for await (const page of inner.query(q, { parsed: true }, signal))
        for (const hit of page)
          if (hit.parsed?.kind === 'calendar')
            for (const i of hit.parsed.index.instances)
              if (i.start < range.end && i.end > range.start && i.freeBusy !== 'FREE')
                out.push({ start: i.start, end: i.end, freeBusy: i.freeBusy })
      return out.sort((a, b) => a.start - b.start)
    },
    async perUser(ids, signal) {
      return isOwner ? new Map() : sd.perUserEvents(principal, ids, signal)
    },
    async setPerUser(id, data, _origin, signal) {
      if (isOwner) throw refuse.cannot("the owner's per-user data is the event itself")
      const [object] = await view.getById([id], {}, signal)
      if (!object) throw new GroupwareError('GW_NO_OBJECT', `object ${id} does not exist`)
      const { collection } = await need(object.collection, 's', signal)
      return publish(await sd.setPerUserEvent(principal, id, data, signal), collection.kind)
    },
    close: () => inner.close(),
  }
  return view
}

async function first<T>(pages: AsyncIterable<readonly T[]>): Promise<T[]> {
  for await (const page of pages) return [...page]
  return []
}
