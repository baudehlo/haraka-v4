import type { Grantee, PrincipalId, Rights } from '@haraka/core'
import { hasRights, PRESETS } from '@haraka/core'
import { GroupwareError } from '@haraka/groupware'
import type { AclEntry, VisibleCollection } from '@haraka/store'
import { CS, D, DavError, xmlResponse } from './http.ts'
import { mountName } from './mounts.ts'
import { DAV_PREFIX, type DavPath, davHref, parseDavPath } from './paths.ts'
import { type DavResourceType, sharedPrivileges } from './privileges.ts'
import { type DavRequest, needPrivileges, type Resource, requirePrivilege, resolve } from './resource.ts'
import { child, elements, parseXml, textOf, XmlError, type XmlElement, x } from './xml.ts'

/**
 * Sharing over WebDAV (docs/s0-share/DESIGN.md §5.3, SH31): draft-pot-webdav-resource-sharing-04 `DAV:share-resource`
 * and Apple's `CS:share` (CalendarServer caldav-sharing) both set the same grant, instantly: no invitation to accept.
 * `DAV:invite`, `CS:invite` and `DAV:acl` show the grants to holders of `a`; the RFC 3744 ACL method stays
 * unsupported.
 */

export type ShareAccess = 'read' | 'read-write' | 'no-access'

/** What a grant reads as in draft-pot share-access: `w` is read-write, `r` read; anything else no access. */
export function accessOf(rights: Rights): ShareAccess {
  if (rights.includes('w')) return 'read-write'
  return rights.includes('r') ? 'read' : 'no-access'
}

/** A grantee as DAV shows it. */
export interface GranteeInfo {
  readonly grantee: Grantee
  /** The principal URL, or for a group `/dav/principals/$name/`, for `anyone` `/dav/principals/anyone/`. */
  readonly href: string
  /** `mailto:` of an individual's first address; the href otherwise. */
  readonly address: string
  readonly name: string
}

const ANYONE_HREF = `${DAV_PREFIX}/principals/anyone/`

export async function granteeInfo(req: DavRequest, grantee: Grantee): Promise<GranteeInfo | null> {
  if (grantee === 'anyone') return { grantee, href: ANYONE_HREF, address: ANYONE_HREF, name: 'anyone' }
  const p = await req.directoryPrincipal(grantee as PrincipalId)
  if (p === null) return null
  if (p.account === null) {
    const href = `${DAV_PREFIX}/principals/${encodeURIComponent(`$${p.name}`)}/`
    return { grantee, href, address: href, name: p.displayName ?? p.name }
  }
  const href = davHref({ type: 'principal', account: p.account })
  return { grantee, href, address: p.emails[0] ? `mailto:${p.emails[0]}` : href, name: p.displayName ?? p.name }
}

async function entries(req: DavRequest, acl: readonly AclEntry[]) {
  const out: (GranteeInfo & { rights: Rights })[] = []
  for (const e of acl) {
    const info = await granteeInfo(req, e.identifier as Grantee)
    if (info) out.push({ ...info, rights: e.rights })
  }
  return out
}

const isShareable = (r: Resource) => (r.type === 'calendar' || r.type === 'addressbook') && r.collection !== null

/** The ACL a holder of `a` may read; null when the user may not (403 for the property). */
const aclOf = (r: Resource): readonly AclEntry[] | null =>
  r.privileges.has('{DAV:}read-acl') ? (r.collection?.acl ?? []) : null

/** RFC 3744 §5.5 DAV:acl: the owner's protected ACE, then one per grantee, its privileges from its rights. */
export async function aclProperty(r: Resource, req: DavRequest): Promise<XmlElement[] | 'forbidden'> {
  const acl = aclOf(r)
  if (acl === null) return 'forbidden'
  const type = r.type as DavResourceType
  const grant = (privileges: readonly string[]) =>
    x(
      D('grant'),
      {},
      privileges.map((p) => x(D('privilege'), {}, x(p))),
    )
  const owner = x(
    D('ace'),
    {},
    x(D('principal'), {}, x(D('href'), {}, davHref({ type: 'principal', account: r.account as never }))),
    grant([D('all')]),
    x(D('protected')),
  )
  const aces = (await entries(req, acl)).map((e) =>
    x(
      D('ace'),
      {},
      x(D('principal'), {}, e.grantee === 'anyone' ? x(D('authenticated')) : x(D('href'), {}, e.href)),
      grant(sharedPrivileges(type, e.rights)),
    ),
  )
  return [owner, ...aces]
}

/** draft-pot §5.3.2 DAV:invite: every sharee with its access; instant sharing accepts on the sharee's behalf. */
export async function inviteProperty(r: Resource, req: DavRequest): Promise<XmlElement[] | 'forbidden'> {
  const acl = aclOf(r)
  if (acl === null) return 'forbidden'
  return (await entries(req, acl))
    .filter((e) => accessOf(e.rights) !== 'no-access')
    .map((e) =>
      x(
        D('sharee'),
        {},
        x(D('href'), {}, e.address),
        x(D('prop'), {}, x(D('displayname'), {}, e.name)),
        x(D('share-access'), {}, x(D(accessOf(e.rights)))),
        x(D('invite-accepted')),
      ),
    )
}

/** Apple's CS:invite (caldav-sharing): the organizer, then each sharee with its access. */
export async function csInviteProperty(r: Resource, req: DavRequest): Promise<XmlElement[] | 'forbidden'> {
  const acl = aclOf(r)
  if (acl === null) return 'forbidden'
  const owner = davHref({ type: 'principal', account: r.account as never })
  const ownerName = (await req.principalOf(r.account as never))?.displayName
  return [
    x(CS('organizer'), {}, x(D('href'), {}, owner), ownerName && x(CS('common-name'), {}, ownerName)),
    ...(await entries(req, acl))
      .filter((e) => accessOf(e.rights) !== 'no-access')
      .map((e) =>
        x(
          CS('user'),
          {},
          x(D('href'), {}, e.address),
          x(CS('common-name'), {}, e.name),
          x(CS('invite-accepted')),
          x(CS('access'), {}, x(CS(accessOf(e.rights)))),
        ),
      ),
  ]
}

/** draft-pot §5.3.1 DAV:share-access: the owner's `shared-owner` or `not-shared`, a sharee's own access. */
export function shareAccessProperty(r: Resource): XmlElement[] | null {
  if (!isShareable(r)) return null
  const c = r.collection as VisibleCollection
  if (r.rights === null) return [x(D(c.acl?.length ? 'shared-owner' : 'not-shared'))]
  return [x(D(accessOf(r.rights)))]
}

/** Calendar Server's resourcetype marks: CS:shared-owner on a shared collection of the owner, CS:shared for sharees. */
export function sharedResourceTypes(r: Resource): string[] {
  if (!isShareable(r)) return []
  if (r.rights !== null) return [CS('shared')]
  return r.collection?.acl?.length ? [CS('shared-owner')] : []
}

/** The owner's URL of a collection a sharee reaches (draft-pot §5.3.3 DAV:share-resource-uri, CS:shared-url). */
export function ownerUrl(r: Resource): string | null {
  if (!isShareable(r) || r.rights === null) return null
  const p = r.path as Extract<DavPath, { type: 'collection' }>
  return davHref({
    type: 'collection',
    kind: p.kind,
    account: r.account as never,
    name: (r.collection as VisibleCollection).name,
  })
}

interface Change {
  readonly href: string
  readonly access: ShareAccess
}

/** The sharees of a `DAV:share-resource` or `CS:share` body. */
function changesOf(body: XmlElement): Change[] {
  if (body.name === D('share-resource'))
    return elements(body, D('sharee')).map((s) => {
      const access = elements(child(s, D('share-access')) ?? x(D('share-access')))[0]?.local
      if (access !== 'read' && access !== 'read-write' && access !== 'no-access') throw new DavError(400)
      return { href: textOf(child(s, D('href')) ?? x(D('href'))).trim(), access }
    })
  if (body.name === CS('share'))
    return [
      ...elements(body, CS('set')).map(
        (s): Change => ({
          href: textOf(child(s, D('href')) ?? x(D('href'))).trim(),
          access: child(s, CS('read-write')) ? 'read-write' : 'read',
        }),
      ),
      ...elements(body, CS('remove')).map(
        (s): Change => ({
          href: textOf(child(s, D('href')) ?? x(D('href'))).trim(),
          access: 'no-access',
        }),
      ),
    ]
  throw new DavError(400)
}

/** A sharee href as `SharingService.resolveGrantee` reads it: principal URLs of this server become addresses. */
export async function granteeText(req: DavRequest, href: string): Promise<string> {
  let pathname: string
  try {
    pathname = new URL(href, req.url).pathname
  } catch {
    return href
  }
  if (pathname === ANYONE_HREF || href === 'DAV:authenticated') return 'anyone'
  const m = new RegExp(`^${DAV_PREFIX}/principals/([^/]+)/?$`).exec(pathname)
  if (!m || /^mailto:/i.test(href)) return href
  const segment = decodeURIComponent(m[1] as string)
  if (segment.startsWith('$')) return segment
  const p = await req.principalOf(segment as never)
  return p?.emails[0] ?? href
}

/**
 * POST of a sharing request to a calendar or address book (SH31): each sharee's grant becomes the preset of its
 * access (read, write; no-access removes it), cut to what the user holds when it is not the owner (SH4). Unknown,
 * foreign and unshareable sharees get one answer, 403, before anything changes.
 */
export async function shareResource(req: DavRequest, path: DavPath, bytes: Uint8Array): Promise<Response> {
  let body: XmlElement
  try {
    body = parseXml(bytes)
  } catch (err) {
    if (err instanceof XmlError || err instanceof TypeError) throw new DavError(400)
    throw err
  }
  const r = await resolve(req, path)
  if (!r.exists) throw new DavError(404)
  if (!isShareable(r)) throw new DavError(403)
  requirePrivilege(r, '{DAV:}share')
  const kind = r.kind as 'calendar' | 'addressbook'
  const actor = await req.actor()
  const grants: { grantee: Grantee; rights: Rights | null }[] = []
  for (const c of changesOf(body)) {
    const grantee = await req.sharing.resolveGrantee(actor, await granteeText(req, c.href), req.signal)
    if (grantee === null) throw new DavError(403)
    const preset = c.access === 'read' ? PRESETS[kind].read : c.access === 'read-write' ? PRESETS[kind].write : null
    const held = r.rights
    grants.push({
      grantee,
      rights: preset === null || held === null ? preset : [...preset].filter((l) => hasRights(held, l)).join(''),
    })
  }
  const view = await req.store(r.account as never)
  const id = (r.collection as VisibleCollection).id
  for (const g of grants)
    await view
      .setAcl(id, { identifier: g.grantee, rights: g.rights || null } as never, req.origin, req.signal)
      .catch((err: unknown) => {
        if (err instanceof GroupwareError && err.code === 'GW_NO_PERMISSION')
          throw needPrivileges(r.href, '{DAV:}share')
        if (err instanceof GroupwareError && err.code === 'GW_FORBIDDEN') throw new DavError(403)
        throw err
      })
  return new Response(null, { status: 200 })
}

/**
 * Apple's CS:invite-reply (caldav-sharing) POSTed to the user's calendar home. Shares are already in place (SH31), so
 * accepting subscribes the user (the mount appears, SH30) and answers its URL in CS:shared-as; declining unsubscribes.
 */
export async function inviteReply(req: DavRequest, bytes: Uint8Array): Promise<Response> {
  let body: XmlElement
  try {
    body = parseXml(bytes)
  } catch (err) {
    if (err instanceof XmlError || err instanceof TypeError) throw new DavError(400)
    throw err
  }
  if (body.name !== CS('invite-reply')) throw new DavError(400)
  const host = textOf(child(child(body, CS('hosturl')) ?? x(CS('hosturl')), D('href')) ?? x(D('href'))).trim()
  let pathname: string
  try {
    pathname = new URL(host, req.url).pathname
  } catch {
    throw new DavError(400)
  }
  const path = parseDavPath(pathname)
  if (path?.type !== 'collection' || path.account === req.principal.account) throw new DavError(403)
  const r = await resolve(req, path)
  if (!r.exists || !isShareable(r)) throw new DavError(404)
  const accepted = child(body, CS('invite-accepted')) !== undefined
  const view = await req.store(r.account as never)
  await view.updateCollection(
    (r.collection as VisibleCollection).id,
    { isSubscribed: accepted },
    req.origin,
    req.signal,
  )
  if (!accepted) return new Response(null, { status: 200 })
  // as CalendarServer answers it: no trailing slash, clients add their own
  const mount = davHref({
    type: 'collection',
    kind: path.kind,
    account: req.principal.account,
    name: mountName(view.owner.name, path.name),
  }).replace(/\/$/, '')
  return xmlResponse(200, x(CS('shared-as'), {}, x(D('href'), {}, mount)))
}
