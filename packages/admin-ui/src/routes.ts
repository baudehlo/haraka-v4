/** Hash routes (`#/domains/example.com/setup`), so the server serves one page and reloads keep the view. */
export type View =
  | 'dashboard'
  | 'domains'
  | 'accounts'
  | 'groups'
  | 'aliases'
  | 'tenants'
  | 'queue'
  | 'bans'
  | 'certificates'
  | 'me'

export interface Route {
  readonly view: View
  /** The domain name, principal id or queue id the view shows. */
  readonly id: string | null
  /** A sub-page of the item: `setup` (the onboarding wizard), `explain`. */
  readonly sub: string | null
}

const VIEWS: ReadonlySet<string> = new Set<View>([
  'dashboard',
  'domains',
  'accounts',
  'groups',
  'aliases',
  'tenants',
  'queue',
  'bans',
  'certificates',
  'me',
])

function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** An unknown or empty hash is the home route (`view: null`); the app picks the home for the user's roles. */
export function parseRoute(hash: string): Route | null {
  const [view = '', id, sub] = hash.replace(/^#\/?/, '').split('/').map(decode)
  if (!VIEWS.has(view)) return null
  return { view: view as View, id: id || null, sub: sub || null }
}

export function formatRoute(r: { view: View; id?: string | null; sub?: string | null }): string {
  let out = `#/${r.view}`
  if (r.id) out += `/${encodeURIComponent(r.id)}`
  if (r.id && r.sub) out += `/${encodeURIComponent(r.sub)}`
  return out
}
