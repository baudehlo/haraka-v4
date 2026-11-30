import type { AccountId } from '@haraka/core'
import type { StoredObject } from '@haraka/groupware'
import { CARD, D, DavError, multistatus, propstatResponse, statusResponse } from './http.ts'
import { type DavPath, davHref, parseDavPath } from './paths.ts'
import { fieldsFor, type PropRequest, propRequestIn, propRequestOf, propstats } from './props.ts'
import { type DavRequest, memberResource, type Resource } from './resource.ts'
import { cardFilter, checkAddressData } from './vcard.ts'
import { child, elements, textOf, type XmlElement, x } from './xml.ts'

/** The report's properties, with every CARDDAV:address-data checked before any card is read (RFC 6352 §10.4). */
function propRequest(body: XmlElement): PropRequest {
  const request = propRequestIn(body) ?? propRequestOf(undefined)
  if (request.type === 'prop')
    for (const el of request.props) if (el.name === CARD('address-data')) checkAddressData(el)
  return request
}

/** The address book a report runs in, and the one object it is limited to when its request-URI names an object. */
function scopeOf(r: Resource): { book: Extract<DavPath, { type: 'collection' }>; only: string | null } {
  const p = r.path as Extract<DavPath, { type: 'collection' | 'object' }>
  if (p.type === 'collection') return { book: p, only: null }
  return { book: { type: 'collection', kind: p.kind, account: p.account, name: p.collection }, only: p.name }
}

/** RFC 6352 §8.7: the named address objects of this address book, in request order. */
export async function addressbookMultiget(req: DavRequest, r: Resource, body: XmlElement): Promise<Response> {
  const collection = r.collection as NonNullable<Resource['collection']>
  const { book: p, only } = scopeOf(r)
  const pr = propRequest(body)
  const wanted: [string, string | null][] = []
  for (const el of elements(body, D('href'))) {
    const raw = textOf(el).trim()
    let pathname: string
    try {
      pathname = new URL(raw, req.url).pathname
    } catch {
      throw new DavError(400)
    }
    const target = parseDavPath(pathname)
    const inBook =
      target?.type === 'object' &&
      target.kind === p.kind &&
      target.account === p.account &&
      target.collection === p.name &&
      (only === null || target.name === only)
    wanted.push([raw, inBook ? target.name : null])
  }
  const names = wanted.flatMap(([, n]) => (n === null ? [] : [n]))
  const found = new Map<string, StoredObject>()
  const store = await req.store(p.account)
  if (names.length)
    for await (const page of store.get(collection.id, names, fieldsFor(pr), req.signal))
      for (const o of page) found.set(o.name, o)
  const responses: XmlElement[] = []
  for (const [href, name] of wanted) {
    const o = name === null ? undefined : found.get(name)
    if (o === undefined) responses.push(statusResponse(href, 404))
    else {
      const path: DavPath = {
        type: 'object',
        kind: p.kind,
        account: p.account as AccountId,
        collection: p.name,
        name: o.name,
      }
      responses.push(propstatResponse(href, await propstats(memberResource(r, path, collection, o), req, pr)))
    }
  }
  return multistatus(responses)
}

/** RFC 6352 §8.6: the address objects matching CARDDAV:filter, at most CARDDAV:limit of them. */
export async function addressbookQuery(req: DavRequest, r: Resource, body: XmlElement): Promise<Response> {
  const collection = r.collection as NonNullable<Resource['collection']>
  const { book: p, only } = scopeOf(r)
  const pr = propRequest(body)
  const matches = cardFilter(child(body, CARD('filter')))
  const limitEl = child(body, CARD('limit'))
  let limit = req.config.limits.max_results
  if (limitEl) {
    const n = Number(textOf(child(limitEl, CARD('nresults')) ?? x(CARD('nresults'))).trim())
    if (!Number.isInteger(n) || n < 1) throw new DavError(400)
    limit = Math.min(limit, n)
  }
  const store = await req.store(p.account)
  const fields = { ...fieldsFor(pr), parsed: true }
  const responses: XmlElement[] = []
  let truncated = false
  scan: for await (const page of store.get(collection.id, only === null ? null : [only], fields, req.signal))
    for (const o of page) {
      const parsed = o.parsed
      if (parsed?.kind !== 'addressbook' || !matches(parsed.vcard)) continue
      if (responses.length === limit) {
        truncated = true
        break scan
      }
      const path: DavPath = { type: 'object', kind: p.kind, account: p.account, collection: p.name, name: o.name }
      responses.push(propstatResponse(davHref(path), await propstats(memberResource(r, path, collection, o), req, pr)))
    }
  // RFC 6352 §8.6.1: a truncated result says so with a 507 for the request-URI
  if (truncated) responses.push(statusResponse(r.href, 507, x(D('number-of-matches-within-limits'))))
  return multistatus(responses)
}
