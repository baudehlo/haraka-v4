import { decodeCharset } from './charset.ts'

const utf8 = new TextDecoder('utf-8', { fatal: true })

/** Body text in its declared charset; us-ascii (the default) that is really UTF-8 is read as UTF-8. */
export function decodeText(bytes: Uint8Array, charset: string | undefined): string {
  const label = (charset ?? 'us-ascii').toLowerCase()
  if (label === 'us-ascii' || label === 'ascii') {
    try {
      return utf8.decode(bytes)
    } catch {
      return decodeCharset(bytes, 'windows-1252')
    }
  }
  return decodeCharset(bytes, label)
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function entity(name: string): string {
  if (name[0] === '#') {
    const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : `&${name};`
  }
  return ENTITIES[name.toLowerCase()] ?? `&${name};`
}

/** HTML to plain text for search and preview: drops head, script, style and comments, tags become spaces. */
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(head|script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<\/?(?:p|div|br|li|tr|h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (_, n: string) => entity(n))
}

/** RFC 8970 PREVIEW: whitespace collapsed, at most 256 characters. */
export function preview(text: string): string {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, 256).join('')
}
