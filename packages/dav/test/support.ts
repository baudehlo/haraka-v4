import { createLogger, textSink, type AccountId, type PrincipalId } from '@haraka/core'
import { schema } from '@haraka/config'
import type { GroupwareParser, GroupwareService, VCardCodec } from '@haraka/groupware'
import { createGroupwareService, createInProcessNotifier, createMemoryGroupwareDriver } from '@haraka/store'
import { createDavHandler, type DavConfig, davConfigShape, type DavHandlerOptions, type DavPrincipal, parseXml, textOf, type XmlElement } from '@haraka/dav'
import { parseFixture } from '../../../conformance/store/groupware-fixture.ts'

export const fixtureParser: GroupwareParser = {
  parseObject: ((kind: 'calendar' | 'addressbook', bytes: Uint8Array, name: string, opts: { window: { start: number; end: number } }) =>
    parseFixture(kind, bytes, name, opts.window)) as GroupwareParser['parseObject'],
  parseItip() {
    throw new Error('not in the fixture')
  },
}

export const USERS: Readonly<Record<string, DavPrincipal>> = {
  alice: {
    id: 'p-alice' as PrincipalId,
    account: 'acct-alice' as AccountId,
    name: 'alice',
    displayName: 'Alice A',
    emails: ['alice@example.com'],
  },
  bob: { id: 'p-bob' as PrincipalId, account: 'acct-bob' as AccountId, name: 'bob', displayName: 'Bob', emails: [] },
}

export function davConfig(raw: Record<string, unknown> = {}): DavConfig {
  const r = schema(davConfigShape)['~standard'].validate(raw) as { value: DavConfig }
  return r.value
}

export const card = (uid: string, fn: string, emails: readonly string[] = []) =>
  ['BEGIN:VCARD', 'VERSION:4.0', `FN:${fn}`, `UID:${uid}`, ...emails.map((e) => `EMAIL:${e}`), 'END:VCARD', ''].join('\r\n')

export const event = (uid: string, summary = 'Meeting') =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTART:20260302T100000Z',
    'DTEND:20260302T110000Z',
    `SUMMARY:${summary}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')

export interface DavFixture {
  readonly groupware: GroupwareService
  readonly lines: string[]
  /** Sends a request as `user` (Basic); `user: null` sends none. */
  request(
    method: string,
    path: string,
    opts?: { body?: string | Uint8Array; headers?: Record<string, string>; user?: string | null; secure?: boolean },
  ): Promise<Response>
  /** Sends and parses a 207. */
  multistatus(method: string, path: string, body: string, headers?: Record<string, string>): Promise<XmlElement>
}

export function davFixture(
  options: Partial<Pick<DavHandlerOptions, 'parser' | 'vcard' | 'now' | 'maxOpenAccounts'>> & {
    config?: Record<string, unknown>
    groupware?: GroupwareService
    vcard?: VCardCodec
  } = {},
): DavFixture {
  const groupware =
    options.groupware ?? createGroupwareService({ driver: createMemoryGroupwareDriver(), notifier: createInProcessNotifier() })
  const lines: string[] = []
  const log = createLogger({ sinks: [textSink((l) => lines.push(l))], level: 'protocol' }, { scope: 'boot' })
  const config = davConfig(options.config)
  const handler = createDavHandler({
    groupware: () => groupware,
    authenticate: async (request) => {
      const header = request.headers.get('authorization')
      const user = header ? Buffer.from(header.slice(6), 'base64').toString().split(':')[0] : undefined
      const principal = user === undefined ? undefined : USERS[user]
      return principal ? { ok: true, principal } : { ok: false, response: new Response(null, { status: 401 }) }
    },
    config: () => config,
    log,
    parser: 'parser' in options ? options.parser : fixtureParser,
    ...(options.vcard && { vcard: options.vcard }),
    ...(options.now && { now: options.now }),
    ...(options.maxOpenAccounts && { maxOpenAccounts: options.maxOpenAccounts }),
  })
  const request: DavFixture['request'] = (method, path, opts = {}) => {
    const user = opts.user === undefined ? 'alice' : opts.user
    const headers: Record<string, string> = {
      ...(user === null ? {} : { authorization: `Basic ${Buffer.from(`${user}:pw`).toString('base64')}` }),
      ...opts.headers,
    }
    return handler(
      new Request(`http://dav.test${path}`, {
        method,
        headers,
        // bytes, so Request adds no text/plain content type of its own
        ...(opts.body !== undefined && { body: typeof opts.body === 'string' ? new TextEncoder().encode(opts.body) : opts.body }),
      }),
      undefined,
      { ip: '127.0.0.1', secure: opts.secure ?? true },
    )
  }
  return {
    groupware,
    lines,
    request,
    async multistatus(method, path, body, headers = {}) {
      const res = await request(method, path, { body, headers: { 'content-type': 'application/xml', ...headers } })
      const text = await res.text()
      if (res.status !== 207) throw new Error(`${method} ${path}: ${res.status} ${text}`)
      return parseXml(text)
    },
  }
}

/** `{href → {prop clark → [status, text]}}` of a multistatus. */
export function props(ms: XmlElement): Map<string, Map<string, { status: number; el: XmlElement }>> {
  const out = new Map<string, Map<string, { status: number; el: XmlElement }>>()
  for (const r of ms.children) {
    if (typeof r === 'string' || r.name !== '{DAV:}response') continue
    const href = text(r, '{DAV:}href')
    const m = new Map<string, { status: number; el: XmlElement }>()
    for (const ps of r.children) {
      if (typeof ps === 'string' || ps.name !== '{DAV:}propstat') continue
      const status = Number(text(ps, '{DAV:}status').split(' ')[1])
      const prop = ps.children.find((c): c is XmlElement => typeof c !== 'string' && c.name === '{DAV:}prop')
      for (const p of prop?.children ?? []) if (typeof p !== 'string') m.set(p.name, { status, el: p })
    }
    out.set(href, m)
  }
  return out
}

/** The text of the first descendant named `name`. */
export function text(el: XmlElement, name: string): string {
  const found = find(el, name)
  return found ? textOf(found) : ''
}

export function find(el: XmlElement, name: string): XmlElement | undefined {
  for (const c of el.children) {
    if (typeof c === 'string') continue
    if (c.name === name) return c
    const f = find(c, name)
    if (f) return f
  }
  return undefined
}

/** Every `DAV:response` href with its `DAV:status` (status-only responses). */
export function statuses(ms: XmlElement): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of ms.children) {
    if (typeof r === 'string' || r.name !== '{DAV:}response') continue
    const st = r.children.find((c): c is XmlElement => typeof c !== 'string' && c.name === '{DAV:}status')
    if (st) out.set(text(r, '{DAV:}href'), Number(text(r, '{DAV:}status').split(' ')[1]))
  }
  return out
}

export const PROPFIND = (...props: string[]) =>
  `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/"><d:prop>${props.map((p) => `<${p}/>`).join('')}</d:prop></d:propfind>`
