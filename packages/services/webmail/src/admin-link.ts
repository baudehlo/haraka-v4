import type { FetchLike } from './jmap/client.ts'

/** The roles the admin UI has sections for beyond the user's own account. */
const ADMIN_ROLES: ReadonlySet<string> = new Set(['operator', 'tenant-admin'])

export const isAdmin = (roles: readonly string[] | undefined): boolean =>
  roles?.some((r) => ADMIN_ROLES.has(r)) ?? false

/**
 * `adminUrl` when the admin UI answers there and the signed-in principal has an admin role, else null. The admin UI's
 * `config.json` names its API, whose `GET /me` gives the roles for the session cookie both apps share.
 */
export async function adminLink(
  adminUrl: string,
  fetchImpl: FetchLike = (u, i) => fetch(u, i),
): Promise<string | null> {
  if (adminUrl === '') return null
  const get = async (url: string): Promise<unknown> => {
    const res = await fetchImpl(url, { credentials: 'same-origin', headers: { accept: 'application/json' } })
    return res.ok ? res.json() : null
  }
  try {
    const config = (await get(`${adminUrl.replace(/\/?$/, '/')}config.json`)) as { apiUrl?: unknown } | null
    if (typeof config?.apiUrl !== 'string') return null
    const api = config.apiUrl.endsWith('/') ? config.apiUrl : `${config.apiUrl}/`
    const me = (await get(`${api}me`)) as { roles?: string[] } | null
    return isAdmin(me?.roles) ? adminUrl : null
  } catch {
    // an unreachable admin UI or API (another origin outside the CSP) only hides the link
    return null
  }
}
