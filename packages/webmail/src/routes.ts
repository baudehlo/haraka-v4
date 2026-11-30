import { type CalendarView, VIEWS } from './cal/layout.ts'
import type { Id } from './jmap/types.ts'

/** Hash routes, so the server serves one page and reloads and links keep the view. */
export type Route =
  | { readonly kind: 'mail'; readonly mailboxId: Id | null; readonly search: string; readonly thread: Id | null }
  | { readonly kind: 'settings'; readonly tab: string }
  | { readonly kind: 'scheduled' }
  /** `date` is `YYYY-MM-DD`, empty for today. */
  | { readonly kind: 'calendar'; readonly view: CalendarView; readonly date: string }
  | { readonly kind: 'contacts'; readonly card: Id | null }

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').map(safeDecode)
  const thread = parts[2] === 'thread' ? (parts[3] ?? null) : null
  if (parts[0] === 'settings') return { kind: 'settings', tab: parts[1] ?? '' }
  if (parts[0] === 'scheduled') return { kind: 'scheduled' }
  if (parts[0] === 'calendar') {
    const view = VIEWS.find((v) => v === parts[1]) ?? 'week'
    return { kind: 'calendar', view, date: /^\d{4}-\d{2}-\d{2}$/.test(parts[2] ?? '') ? (parts[2] as string) : '' }
  }
  if (parts[0] === 'contacts') return { kind: 'contacts', card: parts[1] || null }
  if (parts[0] === 'search') return { kind: 'mail', mailboxId: null, search: parts[1] ?? '', thread }
  if (parts[0] === 'mailbox') return { kind: 'mail', mailboxId: parts[1] || null, search: '', thread }
  return { kind: 'mail', mailboxId: null, search: '', thread: null }
}

export function formatRoute(r: Route): string {
  if (r.kind === 'settings') return r.tab ? `#/settings/${encodeURIComponent(r.tab)}` : '#/settings'
  if (r.kind === 'scheduled') return '#/scheduled'
  if (r.kind === 'calendar') return `#/calendar/${r.view}${r.date ? `/${r.date}` : ''}`
  if (r.kind === 'contacts') return r.card ? `#/contacts/${encodeURIComponent(r.card)}` : '#/contacts'
  const base = r.search
    ? `#/search/${encodeURIComponent(r.search)}`
    : r.mailboxId
      ? `#/mailbox/${encodeURIComponent(r.mailboxId)}`
      : '#/'
  if (r.thread === null) return base
  return `${base === '#/' ? '#/mailbox/' : base}/thread/${encodeURIComponent(r.thread)}`
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
