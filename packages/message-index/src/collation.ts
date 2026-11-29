/** Simple titlecase mappings that differ from simple uppercase (UnicodeData field 14): the Latin digraphs. */
const TITLE: Record<string, string> = {
  Ǆ: 'ǅ',
  ǅ: 'ǅ',
  ǆ: 'ǅ',
  Ǉ: 'ǈ',
  ǈ: 'ǈ',
  ǉ: 'ǈ',
  Ǌ: 'ǋ',
  ǋ: 'ǋ',
  ǌ: 'ǋ',
  Ǳ: 'ǲ',
  ǲ: 'ǲ',
  ǳ: 'ǲ',
}

/**
 * `i;unicode-casemap` (RFC 5051 §2): each character to its simple titlecase, then full compatibility decomposition.
 * A character whose uppercase is several characters has no simple mapping and stays (`ß`).
 */
export function casemap(text: string): string {
  let out = ''
  for (const ch of text) {
    const title = TITLE[ch]
    if (title) {
      out += title
      continue
    }
    const upper = ch.toUpperCase()
    out += [...upper].length === 1 ? upper : ch
  }
  return out.normalize('NFKD')
}

/** `i;ascii-casemap` (RFC 4790 §9.2). */
export function asciiCasemap(text: string): string {
  return text.replace(/[a-z]+/g, (s) => s.toUpperCase())
}
