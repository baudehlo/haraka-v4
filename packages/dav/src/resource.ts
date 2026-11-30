import type { AccountId, Cancellable, Logger, PrincipalId } from '@haraka/core'
import type {
  Collection,
  CollectionKind,
  GroupwareOrigin,
  GroupwareParser,
  GroupwareStore,
  ObjectFields,
  RecurrenceExpander,
  StoredObject,
  VCardCodec,
} from '@haraka/groupware'
import type { DavConfig } from './config.ts'
import { D, DavError } from './http.ts'
import { type DavPath, davHref, SCHEDULE_OUTBOX } from './paths.ts'
import {
  currentUserPrivileges,
  type DavAccess,
  type DavPrivilege,
  type DavResourceType,
  resourceType,
} from './privileges.ts'
import type { Scheduler } from './scheduling/scheduler.ts'
import { x } from './xml.ts'

/** The authenticated user, as the DAV layer needs it. */
export interface DavPrincipal {
  readonly id: PrincipalId
  readonly account: AccountId
  /** The login. */
  readonly name: string
  readonly displayName: string
  readonly emails: readonly string[]
}

/** One request's state. */
export interface DavRequest {
  readonly request: Request
  readonly url: URL
  readonly principal: DavPrincipal
  readonly config: DavConfig
  readonly log: Logger
  readonly signal: Cancellable
  readonly origin: GroupwareOrigin
  readonly now: number
  readonly parser: GroupwareParser | undefined
  readonly vcard: VCardCodec | undefined
  /** A calendar-query's CALDAV:timezone(-id): floating times in its calendar-data are read in it. */
  readonly floatingZone?: string | null
  readonly scheduler: Scheduler | undefined
  /** D2's expander; with it the parser's index holds every recurrence instance in its window. */
  readonly expander: RecurrenceExpander | undefined
  /** The account's store; only the user's own account is opened in this release. */
  store(account: AccountId): Promise<GroupwareStore>
  /** Another account's principal, from the directory; null when there is none or no directory can tell. */
  principalOf(account: AccountId): Promise<DavPrincipal | null>
}

export interface Resource {
  readonly path: DavPath
  readonly href: string
  readonly type: DavResourceType
  readonly kind: CollectionKind | null
  /** The account that owns it; null for the root and the principal collection. */
  readonly account: AccountId | null
  readonly access: DavAccess
  readonly privileges: ReadonlySet<DavPrivilege>
  /** False for a collection or object to be created. */
  readonly exists: boolean
  /** The collection row of a collection, or the parent collection of an object; null for the virtual outbox. */
  readonly collection: Collection | null
  readonly object: StoredObject | null
  /** The principal a principal resource describes. */
  readonly principal?: DavPrincipal
}

const privilegeSet = (type: DavResourceType, access: DavAccess) => new Set(currentUserPrivileges(type, access))

/**
 * The resource a path names, or a 404. Collections and objects that do not exist come back with `exists: false` so
 * PUT and MKCOL can create them; an object whose collection is missing is a 409 (RFC 4918 §9.7.1).
 */
export async function resolve(req: DavRequest, path: DavPath, fields: ObjectFields = {}): Promise<Resource> {
  const href = davHref(path)
  const type = resourceType(path)
  const base = { path, href, type, exists: true, collection: null, object: null }
  if (path.type === 'root' || path.type === 'principals')
    return {
      ...base,
      kind: null,
      account: null,
      access: 'authenticated',
      privileges: privilegeSet(type, 'authenticated'),
    }
  const access: DavAccess = path.account === req.principal.account ? 'owner' : 'authenticated'
  const privileges = privilegeSet(type, access)
  const own = { ...base, account: path.account, access, privileges }
  if (path.type === 'principal') {
    // other principals are readable (attendee lookup, RFC 6638 §2.4.1); an unknown account is 404
    const principal = access === 'owner' ? req.principal : await req.principalOf(path.account)
    if (principal === null) throw new DavError(404)
    return { ...own, kind: null, principal }
  }
  // other accounts' homes and collections: inbox delivery comes with scheduling (D6)
  if (access !== 'owner') throw new DavError(404)
  if (path.type === 'home') return { ...own, kind: path.kind }
  const store = await req.store(path.account)
  if (path.type === 'collection') {
    if (path.kind === 'calendar' && path.name === SCHEDULE_OUTBOX) return { ...own, kind: path.kind }
    const collection = await store.collectionByName(path.kind, path.name, req.signal)
    return { ...own, kind: path.kind, collection, exists: collection !== null }
  }
  const collection =
    path.kind === 'calendar' && path.collection === SCHEDULE_OUTBOX
      ? null
      : await store.collectionByName(path.kind, path.collection, req.signal)
  if (collection === null) return { ...own, kind: path.kind, exists: false }
  let object: StoredObject | null = null
  for await (const page of store.get(collection.id, [path.name], fields, req.signal)) object = page[0] ?? null
  return { ...own, kind: path.kind, collection, object, exists: object !== null }
}

/** RFC 3744 §7.1.1: 403 with DAV:need-privileges naming the resource and privilege. */
export function requirePrivilege(r: Resource, privilege: DavPrivilege): void {
  if (r.privileges.has(privilege)) return
  throw new DavError(
    403,
    x(D('need-privileges'), {}, x(D('resource'), {}, x(D('href'), {}, r.href), x(D('privilege'), {}, x(privilege)))),
  )
}

/** The privileges on a resource's parent collection (bind/unbind, RFC 3744 §3.9–3.10). */
export function parentPrivileges(r: Resource): ReadonlySet<DavPrivilege> {
  const p = r.path
  if (p.type === 'object')
    return privilegeSet(
      resourceType({ type: 'collection', kind: p.kind, account: p.account, name: p.collection }),
      r.access,
    )
  if (p.type === 'collection')
    return privilegeSet(resourceType({ type: 'home', kind: p.kind, account: p.account }), r.access)
  return new Set()
}

export function requireParentPrivilege(r: Resource, privilege: DavPrivilege): void {
  const p = r.path
  const parentHref =
    p.type === 'object'
      ? davHref({ type: 'collection', kind: p.kind, account: p.account, name: p.collection })
      : davHref({ type: 'home', kind: (p as { kind: CollectionKind }).kind, account: r.account as AccountId })
  requirePrivilege({ ...r, href: parentHref, privileges: parentPrivileges(r) }, privilege)
}

/** A member found while listing `parent` (PROPFIND Depth 1, REPORTs): no extra lookups. */
export function memberResource(
  parent: Resource,
  path: DavPath,
  collection: Collection | null,
  object: StoredObject | null = null,
): Resource {
  const type = resourceType(path)
  return {
    path,
    href: davHref(path),
    type,
    kind: parent.kind,
    account: parent.account,
    access: parent.access,
    privileges: privilegeSet(type, parent.access),
    exists: true,
    collection,
    object,
  }
}
