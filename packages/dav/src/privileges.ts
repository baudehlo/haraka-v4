import { type DavPath, SCHEDULE_INBOX, SCHEDULE_OUTBOX } from './paths.ts'

export const NS = {
  dav: 'DAV:',
  caldav: 'urn:ietf:params:xml:ns:caldav',
  carddav: 'urn:ietf:params:xml:ns:carddav',
  calendarserver: 'http://calendarserver.org/ns/',
  apple: 'http://apple.com/ns/ical/',
} as const

/** RFC 3744 §3 and RFC 4791 §6.1.1 / RFC 6638 §6 privileges, in Clark notation. */
export type DavPrivilege =
  | '{DAV:}read'
  | '{DAV:}write'
  | '{DAV:}write-properties'
  | '{DAV:}write-content'
  | '{DAV:}bind'
  | '{DAV:}unbind'
  | '{DAV:}read-current-user-privilege-set'
  | '{urn:ietf:params:xml:ns:caldav}read-free-busy'
  | '{urn:ietf:params:xml:ns:caldav}schedule-deliver'
  | '{urn:ietf:params:xml:ns:caldav}schedule-deliver-invite'
  | '{urn:ietf:params:xml:ns:caldav}schedule-deliver-reply'
  | '{urn:ietf:params:xml:ns:caldav}schedule-query-freebusy'
  | '{urn:ietf:params:xml:ns:caldav}schedule-send'
  | '{urn:ietf:params:xml:ns:caldav}schedule-send-invite'
  | '{urn:ietf:params:xml:ns:caldav}schedule-send-reply'
  | '{urn:ietf:params:xml:ns:caldav}schedule-send-freebusy'

export type DavResourceType =
  | 'root'
  | 'principal-collection'
  | 'principal'
  | 'calendar-home'
  | 'addressbook-home'
  | 'calendar'
  | 'addressbook'
  | 'schedule-inbox'
  | 'schedule-outbox'
  | 'calendar-object'
  | 'address-object'

/**
 * Who is asking about a resource of `account`: its owner, or another authenticated principal of this server. There is
 * no sharing yet (09 §9.4), so the ACL model is these two fixed sets; only DAV:current-user-privilege-set is served
 * (no ACL method, no DAV:acl property).
 */
export type DavAccess = 'owner' | 'authenticated'

export function resourceType(path: DavPath): DavResourceType {
  switch (path.type) {
    case 'root':
      return 'root'
    case 'principals':
      return 'principal-collection'
    case 'principal':
      return 'principal'
    case 'home':
      return path.kind === 'calendar' ? 'calendar-home' : 'addressbook-home'
    case 'collection':
      if (path.kind === 'addressbook') return 'addressbook'
      if (path.name === SCHEDULE_INBOX) return 'schedule-inbox'
      return path.name === SCHEDULE_OUTBOX ? 'schedule-outbox' : 'calendar'
    case 'object':
      return path.kind === 'calendar' ? 'calendar-object' : 'address-object'
  }
}

const D = (p: string) => `{DAV:}${p}` as DavPrivilege
const C = (p: string) => `{urn:ietf:params:xml:ns:caldav}${p}` as DavPrivilege

const READ = [D('read'), D('read-current-user-privilege-set')]
const WRITE = [D('write'), D('write-properties'), D('write-content'), D('bind'), D('unbind')]
const DELIVER = [
  'schedule-deliver',
  'schedule-deliver-invite',
  'schedule-deliver-reply',
  'schedule-query-freebusy',
].map(C)
const SEND = ['schedule-send', 'schedule-send-invite', 'schedule-send-reply', 'schedule-send-freebusy'].map(C)

const OWNER: Readonly<Record<DavResourceType, readonly DavPrivilege[]>> = {
  root: READ,
  'principal-collection': READ,
  principal: READ,
  'calendar-home': [...READ, D('write-properties'), D('bind'), D('unbind')],
  'addressbook-home': [...READ, D('write-properties'), D('bind'), D('unbind')],
  calendar: [...READ, C('read-free-busy'), ...WRITE],
  addressbook: [...READ, ...WRITE],
  'schedule-inbox': [...READ, D('unbind'), ...DELIVER],
  'schedule-outbox': [...READ, ...SEND],
  'calendar-object': [...READ, C('read-free-busy'), D('write'), D('write-properties'), D('write-content')],
  'address-object': [...READ, D('write'), D('write-properties'), D('write-content')],
}

/**
 * Other principals may read principals (attendee lookup, calendar-user-address-set) and deliver to an inbox (local
 * invitations and free-busy, RFC 6638 §6.1); everything else is invisible to them (404).
 */
const AUTHENTICATED: Readonly<Partial<Record<DavResourceType, readonly DavPrivilege[]>>> = {
  root: READ,
  'principal-collection': READ,
  principal: READ,
  'schedule-inbox': DELIVER,
}

/** DAV:current-user-privilege-set (RFC 3744 §5.4): aggregates and the privileges they contain, flat. */
export function currentUserPrivileges(resource: DavResourceType, access: DavAccess): readonly DavPrivilege[] {
  return access === 'owner' ? OWNER[resource] : (AUTHENTICATED[resource] ?? [])
}

/** A node of DAV:supported-privilege-set (RFC 3744 §5.3). */
export interface PrivilegeNode {
  readonly privilege: DavPrivilege
  /** Cannot appear in an ACE on its own (RFC 3744 §5.3 example). */
  readonly abstract?: true
  readonly children: readonly PrivilegeNode[]
}

const leaf = (privilege: DavPrivilege): PrivilegeNode => ({ privilege, children: [] })

const TREE: readonly PrivilegeNode[] = [
  {
    privilege: D('read'),
    children: [{ ...leaf(D('read-current-user-privilege-set')), abstract: true }, leaf(C('read-free-busy'))],
  },
  { privilege: D('write'), children: [D('write-properties'), D('write-content'), D('bind'), D('unbind')].map(leaf) },
  { privilege: C('schedule-deliver'), children: DELIVER.slice(1).map(leaf) },
  { privilege: C('schedule-send'), children: SEND.slice(1).map(leaf) },
]

function prune(nodes: readonly PrivilegeNode[], keep: ReadonlySet<DavPrivilege>): PrivilegeNode[] {
  const out: PrivilegeNode[] = []
  for (const n of nodes) {
    const children = prune(n.children, keep)
    if (keep.has(n.privilege)) out.push({ ...n, children })
    else out.push(...children)
  }
  return out
}

/** DAV:supported-privilege-set of a resource: the tree cut down to what its owner can hold. */
export function supportedPrivileges(resource: DavResourceType): readonly PrivilegeNode[] {
  return prune(TREE, new Set(OWNER[resource]))
}
