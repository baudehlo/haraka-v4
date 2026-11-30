import { deepEqual } from '../../src/codec/jscal-in.ts'

export const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
export const dec = (b: Uint8Array): string => new TextDecoder().decode(b)

/** CRLF line ends, as the RFC examples mean them. */
export const crlf = (s: string): string => `${s.replace(/\r?\n/g, '\r\n')}${s.endsWith('\n') ? '' : '\r\n'}`

/** RFC figures indent continuation lines for layout: one fold, no extra blanks. */
export const unindent = (s: string): string => s.replace(/\n[ \t]+/g, '\n ')

export const ical = (...lines: string[]): Uint8Array =>
  enc(crlf(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...lines, 'END:VCALENDAR'].join('\n')))

export const vevent = (...lines: string[]): Uint8Array =>
  ical('BEGIN:VEVENT', 'UID:u1', 'DTSTAMP:20240101T000000Z', ...lines, 'END:VEVENT')

export const vcard = (version: '3.0' | '4.0', ...lines: string[]): Uint8Array =>
  enc(crlf(['BEGIN:VCARD', `VERSION:${version}`, ...lines, 'END:VCARD'].join('\n')))

/** Order-insensitive equality for jCal/jCard trees: properties and components compared as sorted lists. */
export function sameTree(a: unknown, b: unknown): boolean {
  return deepEqual(normal(a), normal(b))
}

function normal(v: unknown): unknown {
  if (!Array.isArray(v)) return v
  const items = v.map(normal)
  return items.every((x) => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'object')
    ? [...items].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)))
    : items
}

export { deepEqual }
