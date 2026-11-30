import type { AccountId } from '@haraka/core'
import type { Collection, CollectionKind, ObjectFields, StoredObject } from '@haraka/groupware'
import { checkCalendarData } from './calendar-data.ts'
import { CAL, CARD, D, DavError, multistatus, propstatResponse, statusResponse } from './http.ts'
import { type DavPath, parseDavPath } from './paths.ts'
import { fieldsFor, type PropRequest, propRequestIn, propRequestOf, propstats } from './props.ts'
import { type DavRequest, memberResource, type Resource } from './resource.ts'
import { checkAddressData } from './vcard.ts'
import { elements, textOf, type XmlElement } from './xml.ts'

/** A report's properties, with every address-data and calendar-data checked before any object is read. */
export function reportProps(body: XmlElement): { request: PropRequest; fields: ObjectFields } {
  const request = propRequestIn(body) ?? propRequestOf(undefined)
  if (request.type === 'prop')
    for (const el of request.props) {
      if (el.name === CARD('address-data')) checkAddressData(el)
      if (el.name === CAL('calendar-data')) checkCalendarData(el)
    }
  return { request, fields: fieldsFor(request) }
}

/**
 * Where a report looks: one collection (or one object of it), or every collection of a home — CalendarServer-style
 * clients query and multiget across the home.
 */
export interface ReportScope {
  readonly kind: CollectionKind
  readonly account: AccountId
  /** Null for the whole home. */
  readonly collection: string | null
  /** The one object a request-URI names. */
  readonly only: string | null
}

export function scopeOf(r: Resource): ReportScope {
  const p = r.path as Extract<DavPath, { type: 'home' | 'collection' | 'object' }>
  if (p.type === 'home') return { kind: p.kind, account: p.account, collection: null, only: null }
  if (p.type === 'collection') return { kind: p.kind, account: p.account, collection: p.name, only: null }
  return { kind: p.kind, account: p.account, collection: p.collection, only: p.name }
}

/** The collections a report reads: the one named, or the home's (the scheduling inbox only when named). */
export async function scopeCollections(
  req: DavRequest,
  r: Resource,
  scope: ReportScope,
): Promise<readonly Collection[]> {
  if (scope.collection !== null) return [r.collection as Collection]
  const store = await req.store(scope.account)
  return (await store.collections(scope.kind, req.signal)).filter((c) => c.role !== 'inbox')
}

/** A member resource of a report's results. */
export function objectResource(r: Resource, scope: ReportScope, collection: Collection, o: StoredObject): Resource {
  const path: DavPath = {
    type: 'object',
    kind: scope.kind,
    account: scope.account,
    collection: collection.name,
    name: o.name,
  }
  return memberResource(r, path, collection, o)
}

/** RFC 6352 §8.7 addressbook-multiget and RFC 4791 §7.9 calendar-multiget: the named objects, in request order. */
export async function multiget(req: DavRequest, r: Resource, body: XmlElement): Promise<Response> {
  const scope = scopeOf(r)
  const pr = reportProps(body)
  const wanted: [string, { collection: string; name: string } | null][] = []
  for (const el of elements(body, D('href'))) {
    const raw = textOf(el).trim()
    let pathname: string
    try {
      pathname = new URL(raw, req.url).pathname
    } catch {
      throw new DavError(400)
    }
    const t = parseDavPath(pathname)
    const inScope =
      t?.type === 'object' &&
      t.kind === scope.kind &&
      t.account === scope.account &&
      (scope.collection === null || t.collection === scope.collection) &&
      (scope.only === null || t.name === scope.only)
    wanted.push([raw, inScope ? { collection: t.collection, name: t.name } : null])
  }
  const store = await req.store(scope.account)
  const found = new Map<string, { collection: Collection; object: StoredObject }>()
  const byCollection = Map.groupBy(
    wanted.flatMap(([, w]) => (w === null ? [] : [w])),
    (w) => w.collection,
  )
  for (const [name, items] of byCollection) {
    const collection = await store.collectionByName(scope.kind, name, req.signal)
    if (collection === null) continue
    for await (const page of store.get(
      collection.id,
      items.map((i) => i.name),
      pr.fields,
      req.signal,
    ))
      for (const o of page) found.set(`${name}/${o.name}`, { collection, object: o })
  }
  const responses: XmlElement[] = []
  for (const [href, w] of wanted) {
    const hit = w === null ? undefined : found.get(`${w.collection}/${w.name}`)
    if (hit === undefined) responses.push(statusResponse(href, 404))
    else
      responses.push(
        propstatResponse(href, await propstats(objectResource(r, scope, hit.collection, hit.object), req, pr.request)),
      )
  }
  return multistatus(responses)
}
