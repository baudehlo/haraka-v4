import type { Email, EmailAddress } from './jmap/types.ts'

export interface Contact {
  readonly name: string | null
  readonly email: string
  /** How often the address was seen; sent-to counts more than received-from. */
  readonly score: number
}

/**
 * Address-book candidates from mail the client has already loaded: people written to (weight 3) and people who
 * wrote (weight 1). No server address book is needed (JMAP Contacts is not offered yet).
 */
export function collectContacts(emails: Iterable<Email>, own: ReadonlySet<string>): Contact[] {
  const byEmail = new Map<string, { name: string | null; email: string; score: number }>()
  const add = (a: EmailAddress, weight: number): void => {
    const key = a.email.toLowerCase()
    if (key === '' || own.has(key)) return
    const c = byEmail.get(key)
    if (c === undefined) byEmail.set(key, { name: a.name || null, email: a.email, score: weight })
    else {
      c.score += weight
      c.name ??= a.name || null
    }
  }
  for (const e of emails) {
    const fromMe = (e.from ?? []).some((a) => own.has(a.email.toLowerCase()))
    if (fromMe) for (const a of [...(e.to ?? []), ...(e.cc ?? []), ...(e.bcc ?? [])]) add(a, 3)
    else for (const a of e.from ?? []) add(a, 1)
  }
  return [...byEmail.values()]
}

/** The part of an address field being typed: everything after the last separator outside quotes and brackets. */
export function currentToken(field: string): { readonly start: number; readonly text: string } {
  let start = 0
  let quoted = false
  let angle = false
  for (let i = 0; i < field.length; i++) {
    const c = field[i]
    if (c === '"' && !angle) quoted = !quoted
    else if (c === '<' && !quoted) angle = true
    else if (c === '>' && !quoted) angle = false
    else if ((c === ',' || c === ';') && !quoted && !angle) start = i + 1
  }
  const raw = field.slice(start)
  const lead = raw.length - raw.trimStart().length
  return { start: start + lead, text: raw.trim() }
}

/** Contacts whose name words or address start with the typed text, best first. */
export function suggest(contacts: readonly Contact[], typed: string, limit = 6): Contact[] {
  const q = typed.trim().toLowerCase()
  if (q.length < 1) return []
  const matches = (c: Contact): boolean =>
    c.email.toLowerCase().startsWith(q) ||
    (c.email.split('@')[1] ?? '').toLowerCase().startsWith(q) ||
    (c.name ?? '')
      .toLowerCase()
      .split(/\s+/)
      .some((w) => w.startsWith(q)) ||
    (c.name ?? '').toLowerCase().startsWith(q)
  return contacts
    .filter(matches)
    .sort((a, b) => b.score - a.score || a.email.localeCompare(b.email))
    .slice(0, limit)
}

/** Replaces the token being typed with the chosen address and leaves the field ready for the next one. */
export function complete(field: string, chosen: string): string {
  const { start } = currentToken(field)
  const head = field.slice(0, start).replace(/\s*$/, '')
  return `${head}${head ? ' ' : ''}${chosen}, `
}
