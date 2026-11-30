import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import type { JSCalendarEvent } from '@haraka/groupware'
import { fromJSCalendar, parseICalendar, serializeICalendar, toJSCalendar } from '@haraka/groupware'
import { crlf, enc } from './support/codec.ts'

/**
 * The conversion examples of draft-ietf-calext-jscalendar-icalendar-31 (§1.3 notation), extracted from the draft text
 * (fixtures/rfc-corpus.json). Each example applies in both directions: iCalendar → JSCalendar must contain what the
 * example shows, and JSCalendar → iCalendar → JSCalendar must keep it.
 */
const corpus = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/rfc-corpus.json'), 'utf8')) as {
  'jscalendar-icalendar-31': { figure: number; icalendar: string; jscalendar: string }[]
}

type Obj = Record<string, unknown>

/** §1.3.1: implicit VCALENDAR/VEVENT, "..." for omitted content, mandatory properties filled in. */
export function exampleICalendar(text: string): Uint8Array {
  const lines = text.split('\n').filter((l) => l.trim() !== '...')
  const top = lines.find((l) => l.startsWith('BEGIN:'))
  let body = lines
  if (!lines.some((l) => l === 'BEGIN:VCALENDAR')) {
    const wrapEvent = !top || !['BEGIN:VEVENT', 'BEGIN:VTIMEZONE'].includes(top)
    body = ['BEGIN:VCALENDAR', ...(wrapEvent ? ['BEGIN:VEVENT', ...lines, 'END:VEVENT'] : lines), 'END:VCALENDAR']
  }
  if (!body.includes('BEGIN:VEVENT')) body = [...body.slice(0, -1), 'BEGIN:VEVENT', 'END:VEVENT', ...body.slice(-1)]
  const out: string[] = []
  const stack: string[] = []
  const filled = (name: string) => {
    const at = out.lastIndexOf(`BEGIN:${name}`)
    const has = (p: string) => out.slice(at).some((l) => l.startsWith(`${p}:`) || l.startsWith(`${p};`))
    if (name === 'VEVENT') {
      if (!has('UID')) out.push('UID:CC0A494A-6E07-4827-8294-0752DD1ECFA4')
      if (!has('DTSTAMP')) out.push('DTSTAMP:20060102T030405Z')
      if (!has('DTSTART') && !has('RECURRENCE-ID')) out.push('DTSTART:20060102T030405Z')
    }
    if (name === 'VALARM' && !has('TRIGGER')) out.push('TRIGGER:-PT15M')
  }
  for (const l of body) {
    if (l.startsWith('BEGIN:')) stack.push(l.slice(6))
    if (l.startsWith('END:')) {
      while (stack.length > 0 && stack.at(-1) !== l.slice(4)) {
        const open = stack.pop() as string
        filled(open)
        out.push(`END:${open}`)
      }
      filled(l.slice(4))
      stack.pop()
    }
    out.push(l)
  }
  while (stack.length > 0) {
    const open = stack.pop() as string
    filled(open)
    out.push(`END:${open}`)
  }
  return enc(crlf(out.join('\n')))
}

/** §1.3.2: implicit braces, `"...": ""` members and trailing commas. */
export function exampleJSON(text: string): Obj {
  const cleaned = text
    .split('\n')
    .filter((l) => !/^\s*\.\.\.\s*,?$/.test(l))
    .join('\n')
    .replace(/,(\s*[}\]])/g, '$1')
  try {
    return JSON.parse(cleaned) as Obj
  } catch {
    return JSON.parse(`{${cleaned}}`) as Obj
  }
}

const DEFAULTS: Readonly<Record<string, unknown>> = {
  showWithoutTime: false,
  duration: 'PT0S',
  sequence: 0,
  priority: 0,
  freeBusyStatus: 'busy',
  privacy: 'public',
  status: 'confirmed',
  relativeTo: 'start',
  isOwner: false,
  expectReply: false,
  interval: 1,
  rscale: 'gregorian',
  skip: 'omit',
  firstDayOfWeek: 'mo',
}
/** §1.3.3: keys of these maps are illustrative unless JSID sets them. */
const ID_MAPS = new Set(['participants', 'alerts', 'locations', 'links', 'virtualLocations'])

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Every member `expected` shows is in `actual`; a default may be missing. Returns the first difference. */
export function contains(expected: unknown, actual: unknown, where = ''): string | null {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length)
      return `${where}: ${JSON.stringify(actual)} for ${JSON.stringify(expected)}`
    const left = [...actual]
    for (const e of expected) {
      const i = left.findIndex((a) => contains(e, a) === null)
      if (i < 0) return `${where}: no match for ${JSON.stringify(e)} in ${JSON.stringify(actual)}`
      left.splice(i, 1)
    }
    return null
  }
  if (!isObj(expected))
    return expected === actual ? null : `${where}: ${JSON.stringify(actual)} for ${JSON.stringify(expected)}`
  if (!isObj(actual)) return `${where}: ${JSON.stringify(actual)} for an object`
  const idMap = ID_MAPS.has(where.split('/').at(-1) ?? '')
  for (const [k, v] of Object.entries(expected)) {
    if (k === '...') continue
    if (idMap && !(k in actual)) {
      const match = Object.values(actual).some((a) => contains(v, a, `${where}/*`) === null)
      if (!match) return `${where}/${k}: none of ${JSON.stringify(actual)} matches ${JSON.stringify(v)}`
      continue
    }
    if (!(k in actual)) {
      if (k === '@type' || DEFAULTS[k] === v) continue
      return `${where}/${k}: missing (${JSON.stringify(v)})`
    }
    const d = contains(v, actual[k], `${where}/${k}`)
    if (d) return d
  }
  return null
}

const entriesOf = (expected: Obj): Obj[] => (expected['@type'] === 'Group' ? (expected.entries as Obj[]) : [expected])

/**
 * Figures whose round trip differs on purpose, with the reason (docs/d1-codec/DECISIONS.md). The iCalendar →
 * JSCalendar direction has no deviations.
 */
const DEVIATIONS: Readonly<Record<number, string>> = {
  21: 'a VALARM without UID gets UID set to its alert id, so the id survives later conversions',
}

/** Group-only examples: `toJSCalendar` returns the events, so VCALENDAR-level properties have no JSON form here. */
const groupOnly = (expected: Obj) => expected['@type'] === 'Group' && !Array.isArray(expected.entries)

describe('draft-ietf-calext-jscalendar-icalendar-31 conversion examples', () => {
  for (const ex of corpus['jscalendar-icalendar-31']) {
    const deviation = DEVIATIONS[ex.figure]
    it(`Figure ${ex.figure}${deviation ? ` (deviation: ${deviation})` : ''}`, () => {
      const expected = exampleJSON(ex.jscalendar)
      if (groupOnly(expected)) return
      const { events } = toJSCalendar(parseICalendar(exampleICalendar(ex.icalendar)))
      const again = toJSCalendar(parseICalendar(serializeICalendar(fromJSCalendar(events)))).events
      for (const [label, got] of [
        ['iCalendar → JSCalendar', events],
        ['round trip', again],
      ] as const) {
        const wanted = entriesOf(expected)
        const diffs = wanted.map((w, i) => contains(w, (got as JSCalendarEvent[])[i] ?? {}, ''))
        const diff = diffs.find((d) => d !== null) ?? null
        if (deviation && label === 'round trip')
          assert.notEqual(diff, null, `${label}: the deviation no longer applies`)
        else assert.equal(diff, null, `${label}: ${diff}\n${JSON.stringify(got, null, 1)}`)
      }
    })
  }
})
