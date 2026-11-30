import type { AccountId } from '@haraka/core'
import {
  type CalendarComponent,
  type Collection,
  icalendarCodec,
  isIanaZone,
  type JCalComponent,
  type JCalProperty,
  type ParsedCalendar,
  type StoredObject,
} from '@haraka/groupware'
import { icalText, indexOverlaps, propertyTime, timeRange, zoneOfVtimezone, zoneOffset } from './calendar-data.ts'
import { CAL, D, DavError, multistatus, propstatResponse, statusResponse } from './http.ts'
import { type DavPath, davHref } from './paths.ts'
import { propstats } from './props.ts'
import { type DavRequest, memberResource, type Resource } from './resource.ts'
import { reportProps, scopeOf } from './reports.ts'
import { textMatch } from './vcard.ts'
import { child, elements, textOf, type XmlElement, x } from './xml.ts'

type Range = { start: number; end: number }

interface FilterCtx {
  /** The zone floating times are read in. */
  readonly zone: string | null
  readonly parsed: ParsedCalendar
}

type CompTest = (comp: JCalComponent, ctx: FilterCtx, depth: number) => boolean

const nameOf = (el: XmlElement) => {
  const name = el.attrs.name
  if (!name) throw new DavError(400)
  return name.toLowerCase()
}

/** RFC 4791 §9.7.3 CALDAV:param-filter. */
function paramFilter(el: XmlElement): (p: JCalProperty) => boolean {
  const name = nameOf(el)
  const notDefined = child(el, CAL('is-not-defined')) !== undefined
  const tm = child(el, CAL('text-match'))
  const test = tm && textMatch(tm, 'i;ascii-casemap')
  return (p) => {
    const raw = p[1][name]
    if (notDefined) return raw === undefined
    if (raw === undefined) return false
    return test === undefined || (typeof raw === 'string' ? [raw] : raw).some((v) => test(v))
  }
}

/** RFC 4791 §9.7.2 CALDAV:prop-filter: some instance of the property passes every test. */
function propFilter(el: XmlElement): (comp: JCalComponent, ctx: FilterCtx) => boolean {
  const name = nameOf(el)
  const notDefined = child(el, CAL('is-not-defined')) !== undefined
  const tr = child(el, CAL('time-range'))
  const range = tr && timeRange(tr)
  const tm = child(el, CAL('text-match'))
  const text = tm && textMatch(tm, 'i;ascii-casemap')
  const params = elements(el, CAL('param-filter')).map(paramFilter)
  return (comp, ctx) => {
    const props = comp[1].filter((p) => p[0] === name)
    if (notDefined) return props.length === 0
    return props.some((p) => {
      if (range) {
        const t = propertyTime(p, ctx.zone)
        if (t === null || !(t >= range.start && t < range.end)) return false
      }
      if (text && !text(icalText(p))) return false
      return params.every((f) => f(p))
    })
  }
}

/**
 * A component's time-range test (RFC 4791 §9.9) from the object's index: the instances for a top-level component,
 * the alarm triggers for VALARM. Other nested components have no index and pass.
 */
function componentInRange(comp: JCalComponent, range: Range, ctx: FilterCtx, depth: number): boolean {
  const index = ctx.parsed.index
  if (depth === 1) return indexOverlaps(index, range.start, range.end, ctx.zone)
  if (comp[0] === 'valarm') {
    if (!(range.start >= index.window.start && range.end <= index.window.end)) return true
    return index.alarms.some((a) => a.at >= range.start && a.at < range.end)
  }
  return true
}

/** RFC 4791 §9.7.1 CALDAV:comp-filter, tested against one component of its name. */
function compFilter(el: XmlElement): { name: string; notDefined: boolean; test: CompTest } {
  const name = nameOf(el)
  const notDefined = child(el, CAL('is-not-defined')) !== undefined
  const tr = child(el, CAL('time-range'))
  const range = tr && timeRange(tr)
  const props = elements(el, CAL('prop-filter')).map(propFilter)
  const comps = elements(el, CAL('comp-filter')).map(compFilter)
  const test: CompTest = (comp, ctx, depth) => {
    if (range && !componentInRange(comp, range, ctx, depth)) return false
    if (!props.every((p) => p(comp, ctx))) return false
    return comps.every((f) => {
      const subs = comp[2].filter((c) => c[0] === f.name)
      return f.notDefined ? subs.length === 0 : subs.some((c) => f.test(c, ctx, depth + 1))
    })
  }
  return { name, notDefined, test }
}

/** RFC 4791 §9.7 CALDAV:filter: one comp-filter on VCALENDAR. */
export function calendarFilter(el: XmlElement | undefined): (ical: JCalComponent, ctx: FilterCtx) => boolean {
  const top = el && elements(el, CAL('comp-filter'))
  if (top?.length !== 1) throw new DavError(403, CAL('valid-filter'))
  const f = compFilter(top[0] as XmlElement)
  if (f.name !== 'vcalendar') throw new DavError(403, CAL('valid-filter'))
  return (ical, ctx) => (f.notDefined ? ical[0] !== 'vcalendar' : ical[0] === 'vcalendar' && f.test(ical, ctx, 0))
}

/** The top-level component and time range a filter names, to narrow the candidates through the store's index. */
function narrowing(filter: XmlElement | undefined): { component?: CalendarComponent; timeRange?: Range } {
  const comp = filter && child(child(filter, CAL('comp-filter')) ?? filter, CAL('comp-filter'))
  if (!comp || comp.attrs.name === undefined || child(comp, CAL('is-not-defined'))) return {}
  const component = comp.attrs.name.toUpperCase() as CalendarComponent
  const tr = child(comp, CAL('time-range'))
  return { component, ...(tr && { timeRange: timeRange(tr) }) }
}

/** The zone a query reads floating times in: CALDAV:timezone-id or CALDAV:timezone (RFC 7809 §5.3), else the calendar's. */
function queryZone(body: XmlElement, collection: Collection): string | null {
  const id = child(body, CAL('timezone-id'))
  if (id) {
    const zone = textOf(id).trim()
    if (!isIanaZone(zone)) throw new DavError(403, CAL('valid-timezone'))
    return zone
  }
  const tz = child(body, CAL('timezone'))
  if (tz) return zoneOfVtimezone(textOf(tz))
  return collection.timeZone
}

/** RFC 4791 §7.8: the calendar object resources matching CALDAV:filter. */
export async function calendarQuery(req: DavRequest, r: Resource, body: XmlElement): Promise<Response> {
  const collection = r.collection as Collection
  const { book: p, only } = scopeOf(r)
  const pr = reportProps(body)
  const filterEl = child(body, CAL('filter'))
  const matches = calendarFilter(filterEl)
  const zone = queryZone(body, collection)
  const narrow = narrowing(filterEl)
  const store = await req.store(p.account)
  const fields = { data: pr.fields.data === true, parsed: true }
  const responses: XmlElement[] = []
  let truncated = false
  const limit = req.config.limits.max_results
  const consider = async (o: StoredObject): Promise<boolean> => {
    const parsed = o.parsed as ParsedCalendar
    if (!matches(parsed.ical, { zone, parsed })) return true
    if (responses.length === limit) {
      truncated = true
      return false
    }
    const path: DavPath = {
      type: 'object',
      kind: p.kind,
      account: p.account as AccountId,
      collection: p.name,
      name: o.name,
    }
    responses.push(
      propstatResponse(davHref(path), await propstats(memberResource(r, path, collection, o), req, pr.request)),
    )
    return true
  }
  if (only === null && narrow.component) {
    // the index narrows by component and (widened for floating times) time range; every hit is re-checked above
    const widen = 14 * 3600_000
    const range = narrow.timeRange && { start: narrow.timeRange.start - widen, end: narrow.timeRange.end + widen }
    scan: for await (const page of store.query(
      {
        kind: 'calendar',
        collections: [collection.id],
        component: narrow.component,
        ...(range && {
          timeRange: {
            start: Number.isFinite(range.start) ? range.start : null,
            end: Number.isFinite(range.end) ? range.end : null,
          },
        }),
      },
      fields,
      req.signal,
    ))
      for (const o of [...page].sort((a, b) => (a.name < b.name ? -1 : 1))) if (!(await consider(o))) break scan
  } else
    scan: for await (const page of store.get(collection.id, only === null ? null : [only], fields, req.signal))
      for (const o of page) if (!(await consider(o))) break scan
  if (truncated) responses.push(statusResponse(r.href, 507, x(D('number-of-matches-within-limits'))))
  return multistatus(responses)
}

type FbType = 'BUSY' | 'BUSY-TENTATIVE' | 'BUSY-UNAVAILABLE'

const stamp = (t: number) => `${new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z')}`

/**
 * RFC 4791 §7.10 free-busy-query: one VFREEBUSY over the busy instances (FBTYPE per instance from the index, D27) in
 * the range, merged per type and clipped to it.
 */
export async function freeBusyQuery(req: DavRequest, r: Resource, body: XmlElement): Promise<Response> {
  const collection = r.collection as Collection
  const tr = child(body, CAL('time-range'))
  if (!tr) throw new DavError(400)
  const range = timeRange(tr)
  if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) throw new DavError(400)
  const zone = collection.timeZone
  const store = await req.store(r.account as AccountId)
  const busy = new Map<FbType, [number, number][]>()
  for await (const page of store.query(
    {
      kind: 'calendar',
      collections: [collection.id],
      timeRange: { start: range.start - 14 * 3600_000, end: range.end + 14 * 3600_000 },
    },
    { parsed: true },
    req.signal,
  ))
    for (const o of page) {
      const index = (o.parsed as ParsedCalendar).index
      if (index.component !== 'VEVENT' && index.component !== 'VFREEBUSY') continue
      for (const i of index.instances) {
        if (i.freeBusy === 'FREE') continue
        const shift = index.floating ? zoneOffset(zone, i.start) : 0
        const s = Math.max(i.start - shift, range.start)
        const e = Math.min(i.end - shift, range.end)
        if (e <= s) continue
        busy.set(i.freeBusy, [...(busy.get(i.freeBusy) ?? []), [s, e]])
      }
    }
  const props: JCalProperty[] = [
    ['dtstamp', {}, 'date-time', stamp(req.now)],
    ['dtstart', {}, 'date-time', stamp(range.start)],
    ['dtend', {}, 'date-time', stamp(range.end)],
  ]
  for (const type of ['BUSY', 'BUSY-TENTATIVE', 'BUSY-UNAVAILABLE'] as const) {
    const merged: [number, number][] = []
    for (const [s, e] of (busy.get(type) ?? []).sort((a, b) => a[0] - b[0])) {
      const last = merged.at(-1)
      if (last && s <= last[1]) last[1] = Math.max(last[1], e)
      else merged.push([s, e])
    }
    if (merged.length)
      props.push([
        'freebusy',
        { fbtype: type },
        'period',
        ...merged.map(([s, e]) => [stamp(s), stamp(e)]),
      ] as JCalProperty)
  }
  const ical: JCalComponent = [
    'vcalendar',
    [
      ['version', {}, 'text', '2.0'],
      ['prodid', {}, 'text', '-//Haraka//DAV//EN'],
    ],
    [['vfreebusy', props, []]],
  ]
  return new Response(icalendarCodec.serialize(ical) as Uint8Array<ArrayBuffer>, {
    status: 200,
    headers: { 'content-type': 'text/calendar; charset=utf-8' },
  })
}
