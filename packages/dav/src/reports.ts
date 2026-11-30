import type { AccountId } from '@haraka/core'
import type { ObjectFields, StoredObject } from '@haraka/groupware'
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

/** The collection a report runs in, and the one object it is limited to when its request-URI names an object. */
export function scopeOf(r: Resource): { book: Extract<DavPath, { type: 'collection' }>; only: string | null } {
  const p = r.path as Extract<DavPath, { type: 'collection' | 'object' }>
  if (p.type === 'collection') return { book: p, only: null }
  return { book: { type: 'collection', kind: p.kind, account: p.account, name: p.collection }, only: p.name }
}

/** RFC 6352 §8.7 addressbook-multiget and RFC 4791 §7.9 calendar-multiget: the named objects, in request order. */
export async function multiget(req: DavRequest, r: Resource, body: XmlElement): Promise<Response> {
  const collection = r.collection as NonNullable<Resource['collection']>
  const { book: p, only } = scopeOf(r)
  const pr = reportProps(body)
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
    const inScope =
      target?.type === 'object' &&
      target.kind === p.kind &&
      target.account === p.account &&
      target.collection === p.name &&
      (only === null || target.name === only)
    wanted.push([raw, inScope ? target.name : null])
  }
  const names = wanted.flatMap(([, n]) => (n === null ? [] : [n]))
  const found = new Map<string, StoredObject>()
  const store = await req.store(p.account)
  if (names.length)
    for await (const page of store.get(collection.id, names, pr.fields, req.signal))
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
      responses.push(propstatResponse(href, await propstats(memberResource(r, path, collection, o), req, pr.request)))
    }
  }
  return multistatus(responses)
}
