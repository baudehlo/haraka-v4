import type { Cancellable } from '@haraka/core'
import type { GroupwareParser, ImipService, RecurrenceExpander } from '@haraka/groupware'
import type { HttpMount, ServiceFactory } from 'haraka'
import { DAV_PREFIX, WELL_KNOWN_PATHS } from './paths.ts'

/**
 * The DAV header (RFC 4918 §10.1): no locking (class 2), so Finder-style WebDAV mounts are read-only; calendar and
 * contacts clients do not lock.
 */
export const DAV_COMPLIANCE =
  '1, 3, access-control, calendar-access, addressbook, extended-mkcol, calendar-auto-schedule, calendar-no-timezone'

/**
 * `davService(options)` returns the `ServiceFactory` s-server lists in `config/services` (D4). Its service mounts
 * `/dav` (`auth: 'user'`: Basic with app passwords, Bearer, or the webmail cookie through `webAuthServiceRef`) and
 * the well-known redirects, and reads `groupwareServiceRef` and `imipServiceRef` from the context's services.
 * The options are seams for tests; production takes them from the services and `dav.ini`.
 */
export interface DavServiceOptions {
  readonly parser?: GroupwareParser
  readonly expander?: RecurrenceExpander
  readonly imip?: ImipService
  readonly now?: () => number
}

export type DavServiceFactory = (options?: DavServiceOptions) => ServiceFactory

/**
 * RFC 6764 §5: `/.well-known/caldav` and `/.well-known/carddav` redirect to the context path, where the client asks
 * for DAV:current-user-principal. 301, because clients cache it.
 */
export function wellKnownMounts(target = `${DAV_PREFIX}/`): readonly HttpMount[] {
  const handle = async (_request: Request, _signal: Cancellable): Promise<Response> =>
    new Response(null, { status: 301, headers: { location: target } })
  return WELL_KNOWN_PATHS.map((prefix) => ({ prefix, auth: 'none', handle }))
}
