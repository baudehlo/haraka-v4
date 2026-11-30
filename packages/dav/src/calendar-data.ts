import {
  type CalendarIndex,
  icalendarCodec,
  ianaZoneFor,
  intlTimeZones,
  type JCalComponent,
  type JCalProperty,
  type JCalValue,
  type ParsedCalendar,
  type StoredObject,
  vtimezone,
} from '@haraka/groupware'
import { CAL, DavError } from './http.ts'
import type { LiveProperty } from './props.ts'
import type { DavRequest } from './resource.ts'
import { child, elements, type XmlElement } from './xml.ts'

const decoder = new TextDecoder()
export const JCAL_TYPE = 'application/calendar+json'

/** RFC 4791 §9.9 time-range attributes: UTC date-times `YYYYMMDDThhmmssZ`. A missing bound is open. */
export function timeRange(el: XmlElement): { start: number; end: number } {
  const parse = (v: string | undefined, open: number) => {
    if (v === undefined) return open
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(v)
    if (!m) throw new DavError(400)
    return Date.UTC(
      +(m[1] as string),
      +(m[2] as string) - 1,
      +(m[3] as string),
      +(m[4] as string),
      +(m[5] as string),
      +(m[6] as string),
    )
  }
  const start = parse(el.attrs.start, Number.NEGATIVE_INFINITY)
  const end = parse(el.attrs.end, Number.POSITIVE_INFINITY)
  if (el.attrs.start === undefined && el.attrs.end === undefined) throw new DavError(400)
  if (end <= start) throw new DavError(400)
  return { start, end }
}

/** The UTC offset of `zone` at `utc`, 0 without a zone: floating times are read in the calendar's zone (RFC 4791 §9.9). */
export const zoneOffset = (zone: string | null, utc: number): number =>
  zone === null || !Number.isFinite(utc) ? 0 : (intlTimeZones.offset(zone, utc) ?? 0)

/** `[start, end)` overlaps a span; a zero-length span at `s` overlaps when `start <= s < end` (RFC 4791 §9.9). */
export const overlaps = (s: number, e: number, start: number, end: number): boolean =>
  e > s ? start < e && end > s : start <= s && end > s

/**
 * Whether an object's instances overlap `[start, end)`, from its index (D12): the instance spans inside the index
 * window, the overall span of a non-recurring object outside it. A recurring object the window does not cover is a
 * candidate until the expander re-checks it.
 */
export function indexOverlaps(index: CalendarIndex, start: number, end: number, zone: string | null): boolean {
  let s = start
  let e = end
  if (index.floating) {
    s += zoneOffset(zone, start)
    e += zoneOffset(zone, end)
  }
  if (index.start === null) return true
  if (s >= index.window.start && e <= index.window.end)
    return index.instances.some((i) => overlaps(i.start, i.end, s, e))
  if (index.recurrence === null) return overlaps(index.start, index.end ?? Number.POSITIVE_INFINITY, s, e)
  return true
}

/** The UTC instant of a DATE or DATE-TIME property value (TZID by IANA name, floating in `zone`). */
export function propertyTime(p: JCalProperty, zone: string | null): number | null {
  const value = p[3]
  if (typeof value !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(Z)?)?$/.exec(value)
  if (!m) return null
  const local = Date.UTC(
    +(m[1] as string),
    +(m[2] as string) - 1,
    +(m[3] as string),
    +(m[4] ?? 0),
    +(m[5] ?? 0),
    +(m[6] ?? 0),
  )
  if (m[7]) return local
  const tzid = p[1].tzid
  const iana = typeof tzid === 'string' ? ianaZoneFor(tzid) : zone
  if (iana === null) return local
  const local8601 = `${value.slice(0, 10)}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}`
  return intlTimeZones.toUtc(iana, local8601) ?? local
}

/** The text a CALDAV:text-match compares: values joined by `,`, structured parts by `;`. */
export function icalText(p: JCalProperty): string {
  const one = (v: JCalValue): string => {
    if (Array.isArray(v)) return v.map(one).join(';')
    if (v !== null && typeof v === 'object') return Object.values(v).map(one).join(';')
    return v === null ? '' : String(v)
  }
  return p
    .slice(3)
    .map((v) => one(v as JCalValue))
    .join(',')
}

/** The calendar-data a request asks for (RFC 4791 §9.6): 403 for a type this server cannot write. */
export function checkCalendarData(el: XmlElement): void {
  const type = el.attrs['content-type'] ?? 'text/calendar'
  const version = el.attrs.version ?? '2.0'
  if ((type !== 'text/calendar' && type !== JCAL_TYPE) || version !== '2.0')
    throw new DavError(403, CAL('supported-calendar-data'))
  for (const e of [
    child(el, CAL('expand')),
    child(el, CAL('limit-recurrence-set')),
    child(el, CAL('limit-freebusy-set')),
  ])
    if (e) timeRange(e)
}

/** RFC 4791 §9.6.1 CALDAV:comp: the properties and subcomponents a client asked for. */
function selectComponent(comp: JCalComponent, sel: XmlElement): JCalComponent {
  const allprop = child(sel, CAL('allprop')) !== undefined
  const wanted = new Map(
    elements(sel, CAL('prop')).map((p) => [(p.attrs.name ?? '').toLowerCase(), p.attrs.novalue === 'yes']),
  )
  const props = allprop
    ? comp[1]
    : comp[1]
        .filter((p) => wanted.has(p[0]))
        .map((p) => (wanted.get(p[0]) ? ([p[0], p[1], p[2], ''] as JCalProperty) : p))
  const allcomp = child(sel, CAL('allcomp')) !== undefined
  const subs = elements(sel, CAL('comp'))
  const comps = allcomp
    ? comp[2]
    : comp[2].flatMap((c) => {
        const s = subs.find((x) => (x.attrs.name ?? '').toLowerCase() === c[0])
        return s ? [selectComponent(c, s)] : []
      })
  return [comp[0], props, comps]
}

/** RFC 7809 §3.2 `CalDAV-Timezones: T`: VTIMEZONE components for every TZID the data names but does not define. */
export function withTimeZones(ical: JCalComponent, span: { start: number; end: number }): JCalComponent {
  const defined = new Set(
    ical[2].filter((c) => c[0] === 'vtimezone').map((c) => c[1].find((p) => p[0] === 'tzid')?.[3] as string),
  )
  const named = new Set<string>()
  const walk = (c: JCalComponent) => {
    for (const p of c[1]) if (typeof p[1].tzid === 'string') named.add(p[1].tzid)
    for (const s of c[2]) walk(s)
  }
  walk(ical)
  const added: JCalComponent[] = []
  for (const tzid of named) {
    const iana = defined.has(tzid) ? null : ianaZoneFor(tzid)
    if (iana) added.push(vtimezone(iana, span.start, span.end))
  }
  return added.length ? [ical[0], ical[1], [...added, ...ical[2]]] : ical
}

/** The calendar data of an object as asked: the stored bytes unless a selection, jCal or added time zones need a new one. */
export function calendarBytes(
  req: DavRequest,
  o: StoredObject,
  requested: XmlElement | null,
): { text: string; type: string } {
  const data = o.data as Uint8Array
  const parsed = o.parsed as ParsedCalendar | undefined
  const sel = requested && child(requested, CAL('comp'))
  const json = requested?.attrs['content-type'] === JCAL_TYPE
  const zones = req.request.headers.get('caldav-timezones')?.trim().toUpperCase() === 'T'
  if ((!sel && !json && !zones) || parsed === undefined) return { text: decoder.decode(data), type: o.contentType }
  let ical = parsed.ical
  if (zones)
    ical = withTimeZones(ical, {
      start: parsed.index.start ?? parsed.index.window.start,
      end: parsed.index.end ?? parsed.index.window.end,
    })
  if (sel) ical = selectComponent(ical, sel)
  if (json) return { text: JSON.stringify(ical), type: JCAL_TYPE }
  return { text: decoder.decode(icalendarCodec.serialize(ical)), type: 'text/calendar; charset=utf-8' }
}

/** RFC 4791 §9.6 CALDAV:calendar-data in a REPORT's DAV:prop. */
export const calendarDataProperty: LiveProperty = {
  name: CAL('calendar-data'),
  applies: (r) => r.type === 'calendar-object',
  needs: { data: true, parsed: true },
  value(r, req, requested) {
    checkCalendarData(requested)
    return [calendarBytes(req, r.object as StoredObject, requested).text]
  },
}

/** The IANA zone a CALDAV:timezone property's VCALENDAR/VTIMEZONE text names; 403 valid-calendar-data otherwise. */
export function zoneOfVtimezone(text: string): string {
  let tzid: unknown
  try {
    const ical = icalendarCodec.parse(new TextEncoder().encode(text))
    tzid = ical[2].find((c) => c[0] === 'vtimezone')?.[1].find((p) => p[0] === 'tzid')?.[3]
  } catch {
    throw new DavError(403, CAL('valid-calendar-data'))
  }
  const zone = typeof tzid === 'string' ? ianaZoneFor(tzid) : null
  if (zone === null) throw new DavError(403, CAL('valid-calendar-data'))
  return zone
}
