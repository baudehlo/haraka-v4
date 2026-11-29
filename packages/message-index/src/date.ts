import { stripComments } from './params.ts'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** RFC 5322 §4.3 obs-zone; military zones other than Z are unreliable and count as +0000. */
const ZONES: Record<string, number> = {
  ut: 0,
  gmt: 0,
  z: 0,
  edt: -4,
  est: -5,
  cdt: -5,
  cst: -6,
  mdt: -6,
  mst: -7,
  pdt: -7,
  pst: -8,
}

/** Parses an RFC 5322 date-time (with obsolete forms); ms since the epoch, or null when it cannot be read. */
export function parseDate(text: string): number | null {
  const m =
    /^\s*(?:[a-z]+\s*,?\s*)?(\d{1,2})\s*[- ]?\s*([a-z]{3})[a-z]*\s*[- ]?\s*(\d{2,4})\s+(\d{1,2})\s*:\s*(\d{2})(?:\s*:\s*(\d{2}))?\s*(?:([+-])(\d{2})(\d{2})|([a-z]+))?/i.exec(
      stripComments(text),
    )
  if (!m) return null
  const month = MONTHS.indexOf((m[2] as string).toLowerCase())
  if (month < 0) return null
  let year = Number(m[3])
  // RFC 5322 §4.3: two digits are 19xx from 50, 20xx below; three digits add 1900
  if ((m[3] as string).length === 2) year += year < 50 ? 2000 : 1900
  else if ((m[3] as string).length === 3) year += 1900
  let offset = 0
  if (m[7]) offset = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]))
  else if (m[10]) offset = (ZONES[m[10].toLowerCase()] ?? 0) * 60
  const [day, hour, minute, second] = [Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)]
  if (day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return null
  return Date.UTC(year, month, day, hour, minute, second) - offset * 60_000
}
