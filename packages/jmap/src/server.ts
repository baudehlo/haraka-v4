import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { AccountId, Cancellable, Logger, SessionId } from '@haraka/core'
import type { QueueStore } from '@haraka/queue'
import type { StoreService } from '@haraka/store'
import { createGroupwareParser, type GroupwareService, type RecurrenceExpander } from '@haraka/groupware'
import { JmapAccount } from './account.ts'
import type { Authenticator } from './auth.ts'
import { blobBytes, blobMethods, resolveBlob, storeUpload, UploadTooLarge } from './blob.ts'
import { dispatch, type MethodContext, type MethodSpec, parseRequest } from './dispatch.ts'
import { MethodError, type MethodErrorType, RequestError } from './errors.ts'
import { emailMethods } from './mail/email.ts'
import { emailSetMethods } from './mail/email-set.ts'
import { identityMethods } from './mail/identity.ts'
import { mailboxMethods } from './mail/mailbox.ts'
import { mdnMethods } from './mail/mdn.ts'
import { COLLATIONS, queryMethods } from './mail/query.ts'
import { defaultRoute, MAX_DELAYED_SEND, type SubmissionRoute, submissionMethods } from './mail/submission.ts'
import { snippetMethods, threadMethods } from './mail/thread.ts'
import { vacationMethods } from './mail/vacation.ts'
import { CAP, type CoreLimits, DEFAULT_LIMITS, type JmapPrincipal, type JmapResponse } from './protocol.ts'
import { type Changed, PushHub, type TypeState } from './push/hub.ts'
import { toBase64url } from './push/base64url.ts'
import { WebPush } from './push/subscription.ts'
import type { VapidKeys } from './push/vapid.ts'
import { CloseCode, upgradeWebSocket } from './push/websocket.ts'
import { CalendarAlerts } from './calendars/alerts.ts'
import { Groupware, type SchedulingSender } from './calendars/gw.ts'
import { type NotificationInput, recordCalendarEventNotification } from './calendars/notification.ts'
import {
  CALENDAR_CAPABILITIES,
  type CalendarLimits,
  calendarMethods,
  calendarsAccountCapability,
  DEFAULT_CALENDAR_LIMITS,
} from './calendars/index.ts'
import { contactMethods, migrateMetadataContacts } from './contacts.ts'
import { quotaMethods } from './quota.ts'
import {
  JMAP_SIEVE_CAPABILITY,
  metadataScriptStore,
  type ScriptStore,
  type SieveMethodContext,
  sieveCapabilities,
  sieveMethods,
} from '@haraka/sieve'
import type { AccountResolver } from './standard.ts'

export interface JmapServerOptions {
  readonly store: StoreService
  readonly authenticate: Authenticator
  readonly log: Logger
  /** The outbound queue for EmailSubmission; read on each submission so a late-starting queue is picked up. */
  readonly queue?: () => QueueStore | undefined
  readonly route?: SubmissionRoute
  readonly limits?: Partial<CoreLimits>
  /** Absolute base URL for the session's URLs; default: each request's origin. */
  readonly publicUrl?: string
  readonly hostname?: string
  readonly maxPingSeconds?: number
  /** Accounts unused this long, with no push channel, are dropped from memory; default 10 minutes. */
  readonly accountIdleMs?: number
  /** RFC 8292 VAPID key pair for Web Push (advertised per RFC 9749). */
  readonly vapid?: VapidKeys & { readonly subject: string }
  /** PushSubscription lifetime cap; default 7 days. */
  readonly maxSubscriptionAgeMs?: number
  /** Allow `http:` push endpoints (tests, private push services). */
  readonly allowHttpPush?: boolean
  /** Seam for Web Push HTTP calls. */
  readonly pushFetch?: typeof fetch
  /** Sieve scripts for RFC 9661 (s-sieve's store); default: scripts in account metadata, as s-sieve's delivery reads them. */
  readonly sieveScripts?: ScriptStore
  /** Calendars and contacts (d0-dav); without it JMAP Contacts and Calendars are not offered. */
  readonly groupware?: GroupwareService
  /** D2's recurrence expander for the groupware parser and JMAP Calendars. */
  readonly expander?: RecurrenceExpander
  /** D6 scheduling for `sendSchedulingMessages`; without it scheduling changes are refused. */
  readonly schedule?: SchedulingSender
  /** JMAP Calendars (`jmap.ini [calendars] enabled`); needs `groupware`. Default on (d0-dav D16). */
  readonly calendars?: boolean
  /** draft-35 §1.5.1 account limits; default `DEFAULT_CALENDAR_LIMITS`. */
  readonly calendarLimits?: Partial<CalendarLimits>
  readonly now?: () => number
}

export const PATHS = {
  wellKnown: '/.well-known/jmap',
  session: '/jmap/session',
  api: '/jmap/api',
  upload: '/jmap/upload',
  download: '/jmap/download',
  eventSource: '/jmap/eventsource',
  ws: '/jmap/ws',
} as const

const JSON_TYPE = 'application/json; charset=utf-8'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type, Accept, Last-Event-ID',
  'access-control-max-age': '86400',
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': JSON_TYPE, 'cache-control': 'no-cache, no-store', ...CORS, ...headers },
  })

/** RFC 7807 problem details, the RFC 8620 §3.6.1 request-level error format. */
const problem = (status: number, type: string, detail: string, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ type, status, detail, ...extra }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...CORS },
  })

const unauthorized = () =>
  new Response(JSON.stringify({ type: 'about:blank', status: 401, detail: 'authentication required' }), {
    status: 401,
    headers: { 'content-type': 'application/problem+json', 'www-authenticate': 'Basic realm="jmap", Bearer', ...CORS },
  })

async function readBody(request: Request, limit: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array(0)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > limit) return null
    chunks.push(chunk)
  }
  return new Uint8Array(Buffer.concat(chunks))
}

/** Takes one of `limit` slots for `key`; null when all are taken. */
function acquire(counts: Map<string, number>, key: string, limit: number): (() => void) | null {
  const n = counts.get(key) ?? 0
  if (n >= limit) return null
  counts.set(key, n + 1)
  return () => {
    const left = (counts.get(key) as number) - 1
    if (left) counts.set(key, left)
    else counts.delete(key)
  }
}

/** RFC 6266 filename for Content-Disposition. */
const disposition = (name: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`

export interface JmapServer {
  readonly methods: ReadonlyMap<string, MethodSpec>
  readonly capabilities: ReadonlySet<string>
  /** Every HTTP route under the JMAP prefixes. */
  handle(request: Request, signal?: Cancellable): Promise<Response>
  /**
   * Runs a Request object for `principal` in process, as POST /jmap/api does: the same methods, limits, access checks,
   * state and push (the MCP tools use it). Throws the RequestError of a malformed request or a full slot.
   */
  call(principal: JmapPrincipal, request: unknown, signal?: Cancellable): Promise<JmapResponse>
  /** RFC 8887: the `upgrade` event of a node:http server for `/jmap/ws`. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>
  /** Open accounts and live push channels. */
  stats(): { accounts: number; channels: number }
  /** Records a draft-35 §7 CalendarEventNotification for `principal`'s account (an applied iTIP message, D6). */
  calendarNotification(principal: JmapPrincipal, n: NotificationInput): Promise<string>
  close(): Promise<void>
}

export function createJmapServer(opts: JmapServerOptions): JmapServer {
  const limits: CoreLimits = { ...DEFAULT_LIMITS, ...opts.limits }
  const now = opts.now ?? Date.now
  const accounts = new Map<AccountId, JmapAccount>()
  const opening = new Map<AccountId, Promise<JmapAccount>>()
  const inFlight = new Map<string, number>()
  const uploadsInFlight = new Map<string, number>()
  const channels = new Set<() => void>()
  const owners = new Map<AccountId, JmapPrincipal>()
  let closed = false
  // every account a channel subscribes to was opened first, so its owner is known
  const hub = new PushHub((id) => openAccount(owners.get(id) as JmapPrincipal), opts.log)
  const webPush = new WebPush({
    hub,
    log: opts.log,
    ...(opts.vapid ? { vapid: opts.vapid } : {}),
    maxAgeMs: opts.maxSubscriptionAgeMs ?? 7 * 86_400_000,
    allowHttp: opts.allowHttpPush ?? false,
    now,
    ...(opts.pushFetch ? { fetch: opts.pushFetch } : {}),
  })

  const groupware = opts.groupware
    ? new Groupware({
        service: opts.groupware,
        parser: createGroupwareParser(opts.expander ? { expander: opts.expander } : {}),
        ...(opts.expander ? { expander: opts.expander } : {}),
        log: opts.log,
        calendars: opts.calendars ?? true,
        ...(opts.schedule ? { schedule: opts.schedule } : {}),
        onOpen: async (account, store, signal) => {
          await migrateMetadataContacts(account, store, groupware as Groupware, signal)
        },
      })
    : null
  const calendarsOn = groupware?.calendars === true
  const alerts = groupware && calendarsOn ? new CalendarAlerts(groupware, now) : null
  const calendarLimits: CalendarLimits = { ...DEFAULT_CALENDAR_LIMITS, ...opts.calendarLimits }

  const idleMs = opts.accountIdleMs ?? 600_000
  function evictIdle() {
    const before = now() - idleMs
    for (const [id, account] of accounts)
      if (account.lastUsed < before && !hub.watching(id)) {
        accounts.delete(id)
        account.store.close().catch((err) => opts.log.warn(`closing idle account ${id} failed`, err as Error))
      }
  }

  async function openAccount(principal: JmapPrincipal): Promise<JmapAccount> {
    evictIdle()
    const id = principal.accountId
    const found = accounts.get(id)
    if (found) {
      found.lastUsed = now()
      return found
    }
    let pending = opening.get(id)
    if (!pending) {
      pending = (async () => {
        await opts.store.ensureAccount(id)
        const account = new JmapAccount(await opts.store.open(id), principal, now)
        groupware?.attach(account)
        accounts.set(id, account)
        owners.set(id, principal)
        webPush.refresh(account).catch((err) => opts.log.warn(`web push for ${id} failed`, err as Error))
        return account
      })().finally(() => opening.delete(id))
      opening.set(id, pending)
    }
    return pending
  }

  const resolve: AccountResolver = async (ctx: MethodContext, accountId: string) => {
    if (accountId !== ctx.principal.accountId) throw new MethodError('accountNotFound', `no account ${accountId}`)
    return openAccount(ctx.principal)
  }

  const sieveScripts = opts.sieveScripts ?? metadataScriptStore(opts.store)
  const sieveCaps = sieveCapabilities({ scripts: sieveScripts })
  const submission = { queue: opts.queue ?? (() => undefined), route: opts.route ?? defaultRoute, now }
  const email = emailMethods(resolve)
  const query = queryMethods(resolve)
  const sets = emailSetMethods(resolve, { hostname: opts.hostname ?? 'localhost', now })
  const methods = new Map<string, MethodSpec>([
    ['Core/echo', { capability: CAP.core, handler: async (args) => ({ ...args }) }],
    ...mailboxMethods(resolve),
    ['Email/get', { capability: CAP.mail, handler: email.get }],
    ['Email/changes', { capability: CAP.mail, handler: sets.changes }],
    ['Email/query', { capability: CAP.mail, handler: query.query }],
    ['Email/queryChanges', { capability: CAP.mail, handler: query.queryChanges }],
    ['Email/set', { capability: CAP.mail, handler: sets.set }],
    ['Email/import', { capability: CAP.mail, handler: sets.importEmails }],
    ['Email/copy', { capability: CAP.mail, handler: sets.copy }],
    ['Email/parse', { capability: CAP.mail, handler: sets.parse }],
    ...threadMethods(resolve),
    ...snippetMethods(resolve),
    ...identityMethods(resolve),
    ...submissionMethods(resolve, submission),
    ...mdnMethods(resolve, submission),
    ...vacationMethods(resolve),
    ...blobMethods(resolve, limits),
    ...quotaMethods(resolve),
    ...(groupware ? contactMethods(resolve, groupware) : []),
    ...(groupware && calendarsOn ? calendarMethods(resolve, groupware, calendarLimits) : []),
    ...sieveMethods({
      scripts: sieveScripts,
      methodError: (type, description) => new MethodError(type as MethodErrorType, description),
      async upload(ctx: SieveMethodContext, bytes: Uint8Array) {
        const account = await openAccount((ctx as MethodContext).principal)
        return (await storeUpload(account, [bytes], 'application/sieve', limits.maxSizeUpload, ctx.signal)).id
      },
      async download(ctx: SieveMethodContext, blobId: string) {
        const account = await openAccount((ctx as MethodContext).principal)
        return blobBytes(account, blobId, ctx)
      },
    }),
    ...webPush.methods((ctx) => openAccount(ctx.principal)),
  ])
  const capabilities = new Set<string>([
    ...Object.values(CAP).filter((c) => (c !== CAP.vapid || opts.vapid) && (c !== CAP.contacts || groupware)),
    JMAP_SIEVE_CAPABILITY,
    ...(calendarsOn ? CALENDAR_CAPABILITIES : []),
  ])
  const calendarCapabilities = (account: boolean) =>
    calendarsOn
      ? {
          [CALENDAR_CAPABILITIES[0]]: account ? calendarsAccountCapability(calendarLimits) : {},
          [CALENDAR_CAPABILITIES[1]]: {},
        }
      : {}

  function sessionObject(principal: JmapPrincipal, base: string) {
    const id = principal.accountId
    const accountCapabilities = {
      [CAP.mail]: {
        maxMailboxesPerEmail: null,
        maxMailboxDepth: null,
        maxSizeMailboxName: 1024,
        maxSizeAttachmentsPerEmail: limits.maxSizeUpload,
        emailQuerySortOptions: [
          'receivedAt',
          'size',
          'from',
          'to',
          'subject',
          'sentAt',
          'hasKeyword',
          'allInThreadHaveKeyword',
          'someInThreadHaveKeyword',
        ],
        mayCreateTopLevelMailbox: true,
      },
      [CAP.submission]: {
        maxDelayedSend: MAX_DELAYED_SEND,
        submissionExtensions: { FUTURERELEASE: [String(MAX_DELAYED_SEND)] },
      },
      [CAP.vacation]: {},
      [CAP.blob]: {
        maxSizeBlobSet: limits.maxSizeUpload,
        maxDataSources: 64,
        supportedTypeNames: ['Email', 'Thread', 'Mailbox'],
        supportedDigestAlgorithms: ['sha', 'sha-256'],
      },
      [CAP.quota]: {},
      ...(groupware ? { [CAP.contacts]: { maxAddressBooksPerCard: 1, mayCreateAddressBook: true } } : {}),
      [CAP.mdn]: {},
      [JMAP_SIEVE_CAPABILITY]: sieveCaps.account,
      ...calendarCapabilities(true),
    }
    const wsBase = base.replace(/^http/, 'ws')
    const body = {
      capabilities: {
        [CAP.core]: { ...limits, collationAlgorithms: COLLATIONS },
        [CAP.mail]: {},
        [CAP.submission]: {},
        [CAP.vacation]: {},
        [CAP.websocket]: { url: `${wsBase}${PATHS.ws}`, supportsPush: true },
        [CAP.blob]: {},
        [CAP.quota]: {},
        ...(groupware ? { [CAP.contacts]: {} } : {}),
        [CAP.mdn]: {},
        [JMAP_SIEVE_CAPABILITY]: sieveCaps.session,
        ...calendarCapabilities(false),
        ...(opts.vapid ? { [CAP.vapid]: { applicationServerKey: toBase64url(opts.vapid.publicKey) } } : {}),
      },
      accounts: {
        [id]: {
          name: principal.emails[0] ?? principal.username,
          isPersonal: true,
          isReadOnly: false,
          accountCapabilities,
        },
      },
      primaryAccounts: Object.fromEntries(
        [CAP.mail, CAP.submission, CAP.vacation, CAP.blob, CAP.quota, CAP.contacts, CAP.mdn, JMAP_SIEVE_CAPABILITY]
          .filter((c) => c !== CAP.contacts || groupware)
          .concat(calendarsOn ? CALENDAR_CAPABILITIES : [])
          .map((c) => [c, id]),
      ),
      username: principal.username,
      apiUrl: `${base}${PATHS.api}`,
      downloadUrl: `${base}${PATHS.download}/{accountId}/{blobId}/{name}?accept={type}`,
      uploadUrl: `${base}${PATHS.upload}/{accountId}/`,
      eventSourceUrl: `${base}${PATHS.eventSource}?types={types}&closeafter={closeafter}&ping={ping}`,
    }
    const state = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16)
    return { ...body, state }
  }

  const baseOf = (request: Request) => opts.publicUrl?.replace(/\/$/, '') || new URL(request.url).origin

  const requestLog = (principal: JmapPrincipal | null) =>
    opts.log.child({
      conn_id: `jmap-${randomBytes(6).toString('hex')}` as SessionId,
      origin: 'jmap',
      ...(principal ? { account: principal.accountId } : {}),
    })

  async function api(request: Request, principal: JmapPrincipal, log: Logger, signal: Cancellable) {
    const release = acquire(inFlight, principal.username, limits.maxConcurrentRequests)
    if (!release)
      return problem(400, 'urn:ietf:params:jmap:error:limit', 'too many concurrent requests', {
        limit: 'maxConcurrentRequests',
      })
    try {
      const bytes = await readBody(request, limits.maxSizeRequest)
      if (!bytes)
        return problem(400, 'urn:ietf:params:jmap:error:limit', 'request too large', { limit: 'maxSizeRequest' })
      let body: unknown
      try {
        body = JSON.parse(Buffer.from(bytes).toString('utf8'))
      } catch {
        return problem(400, 'urn:ietf:params:jmap:error:notJSON', 'the body is not valid JSON')
      }
      let req: ReturnType<typeof parseRequest>
      try {
        req = parseRequest(body, limits, capabilities)
      } catch (err) {
        const e = err as RequestError
        return problem(e.status, `urn:ietf:params:jmap:error:${e.type}`, e.message, { ...e.extra })
      }
      const session = sessionObject(principal, baseOf(request))
      const response = await dispatch(req, {
        methods,
        capabilities,
        limits,
        principal,
        log,
        signal,
        sessionState: () => session.state,
      })
      return json(response)
    } finally {
      release()
    }
  }

  async function call(principal: JmapPrincipal, body: unknown, signal?: Cancellable): Promise<JmapResponse> {
    const release = acquire(inFlight, principal.username, limits.maxConcurrentRequests)
    if (!release) throw new RequestError('limit', 'too many concurrent requests', { limit: 'maxConcurrentRequests' })
    try {
      const req = parseRequest(body, limits, capabilities)
      const state = sessionObject(principal, opts.publicUrl?.replace(/\/$/, '') ?? '').state
      return await dispatch(req, {
        methods,
        capabilities,
        limits,
        principal,
        log: requestLog(principal),
        signal,
        sessionState: () => state,
      })
    } finally {
      release()
    }
  }

  async function upload(request: Request, principal: JmapPrincipal, accountId: string, signal: Cancellable) {
    if (request.method !== 'POST') return problem(405, 'about:blank', 'POST only')
    if (accountId !== principal.accountId) return problem(404, 'about:blank', 'no such account')
    const release = acquire(uploadsInFlight, principal.username, limits.maxConcurrentUpload)
    if (!release)
      return problem(400, 'urn:ietf:params:jmap:error:limit', 'too many concurrent uploads', {
        limit: 'maxConcurrentUpload',
      })
    try {
      const account = await openAccount(principal)
      const type = request.headers.get('content-type') ?? 'application/octet-stream'
      const body = (request.body ?? []) as AsyncIterable<Uint8Array>
      const result = await storeUpload(account, body, type, limits.maxSizeUpload, signal)
      return json({ accountId, blobId: result.id, type, size: result.size }, 201)
    } catch (err) {
      if (err instanceof UploadTooLarge)
        return problem(413, 'urn:ietf:params:jmap:error:limit', err.message, { limit: 'maxSizeUpload' })
      throw err
    } finally {
      release()
    }
  }

  async function download(request: Request, principal: JmapPrincipal, rest: string[], signal: Cancellable) {
    const [accountId, blobId, name] = rest.map((s) => decodeURIComponent(s))
    if (!accountId || !blobId || accountId !== principal.accountId) return problem(404, 'about:blank', 'not found')
    const account = await openAccount(principal)
    await account.view.sync(signal)
    const blob = await resolveBlob(account, blobId, { signal })
    if (!blob) return problem(404, 'about:blank', 'not found')
    const accept = new URL(request.url).searchParams.get('accept') || blob.type
    return new Response(await blob.open(signal), {
      headers: {
        'content-type': accept,
        'content-length': String(blob.size),
        'content-disposition': disposition(name ?? 'download'),
        'cache-control': 'private, immutable, max-age=31536000',
        ...CORS,
      },
    })
  }

  /** RFC 8620 §7.3 EventSource. */
  async function eventSource(request: Request, principal: JmapPrincipal, log: Logger, signal: Cancellable) {
    const params = new URL(request.url).searchParams
    const types = (params.get('types') || '*').split(',')
    const closeAfter = params.get('closeafter') === 'state'
    const ping = Math.min(Number(params.get('ping') ?? 0) || 0, opts.maxPingSeconds ?? 300)
    const account = await openAccount(principal)
    const encoder = new TextEncoder()
    let open = true
    let stop = () => {}
    const stream = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const write = (event: string, data: unknown) => {
          if (open) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        }
        const end = () => {
          if (!open) return
          stop()
          controller.close()
        }
        const unsubscribe = await hub.subscribe([principal.accountId], types, (changed: Changed) => {
          write('state', { '@type': 'StateChange', changed })
          if (closeAfter) end()
        })
        const timer = ping > 0 ? setInterval(() => write('ping', { interval: ping }), ping * 1000) : undefined
        // draft-ietf-jmap-calendars §6.4: the CalendarAlert pseudo-type, sent as the `calendarAlert` event
        const stopAlerts =
          alerts && (types.includes('*') || types.includes('CalendarAlert'))
            ? alerts.watch(
                account,
                (a) => write('calendarAlert', a),
                (err) => log.warn('calendar alerts failed', err),
              )
            : () => {}
        stop = () => {
          open = false
          unsubscribe()
          stopAlerts()
          clearInterval(timer)
          channels.delete(end)
        }
        channels.add(end)
        signal?.addEventListener('abort', end, { once: true })
        controller.enqueue(encoder.encode(': jmap push\n\n'))
      },
      cancel: () => stop(),
    })
    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        'x-accel-buffering': 'no',
        ...CORS,
      },
    })
  }

  async function handle(request: Request, signal?: Cancellable): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    const principal = await opts.authenticate(request, signal)
    const log = requestLog(principal)
    try {
      if (!principal) return unauthorized()
      const path = url.pathname
      if (path === PATHS.wellKnown || path === `${PATHS.wellKnown}/` || path === PATHS.session) {
        if (request.method !== 'GET') return problem(405, 'about:blank', 'GET only')
        return json(sessionObject(principal, baseOf(request)))
      }
      if (path === PATHS.api || path === `${PATHS.api}/`) {
        if (request.method !== 'POST') return problem(405, 'about:blank', 'POST only')
        return await api(request, principal, log, signal)
      }
      if (path.startsWith(`${PATHS.upload}/`))
        return await upload(
          request,
          principal,
          decodeURIComponent(path.slice(PATHS.upload.length + 1).replace(/\/$/, '')),
          signal,
        )
      if (path.startsWith(`${PATHS.download}/`))
        return await download(request, principal, path.slice(PATHS.download.length + 1).split('/'), signal)
      if (path === PATHS.eventSource || path === `${PATHS.eventSource}/`)
        return await eventSource(request, principal, log, signal)
      if (path === PATHS.ws) return problem(426, 'about:blank', 'WebSocket upgrade required', {})
      return problem(404, 'about:blank', 'not found')
    } catch (err) {
      if (signal?.aborted) log.debug(`${request.method} ${url.pathname} aborted`)
      else log.error(`${request.method} ${url.pathname} failed`, err as Error)
      return problem(500, 'about:blank', 'internal error')
    }
  }

  /** RFC 8887 JMAP over WebSocket. */
  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
    const base = opts.publicUrl ?? `http://${req.headers.host ?? 'localhost'}`
    const principal = await opts.authenticate(new Request(`${base}${req.url ?? '/'}`, { headers }))
    if (!principal) {
      socket.end(
        'HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm="jmap", Bearer\r\nContent-Length: 0\r\n\r\n',
      )
      return
    }
    const ws = upgradeWebSocket(req, socket, head, {
      protocols: ['jmap'],
      requireProtocol: true,
      maxMessageBytes: limits.maxSizeRequest,
    })
    if (!ws) return
    const log = requestLog(principal)
    log.info('websocket open')
    await openAccount(principal)
    let unsubscribe: (() => void) | null = null
    const end = () => ws.close(CloseCode.goingAway, 'server shutting down')
    channels.add(end)
    const send = (o: unknown) => ws.send(JSON.stringify(o))
    const pushState = (states: Readonly<Record<string, TypeState>>) =>
      createHash('sha256').update(JSON.stringify(states)).digest('hex').slice(0, 16)
    const known = new Map<string, Readonly<Record<string, TypeState>>>()
    // messages run one at a time, so a request after WebSocketPushEnable sees the subscription in place
    let queue: Promise<void> = Promise.resolve()
    ws.on('message', (text: string) => {
      const handle = async () => {
        let msg: Record<string, unknown>
        try {
          msg = JSON.parse(text)
        } catch {
          send({ '@type': 'RequestError', type: 'urn:ietf:params:jmap:error:notJSON', status: 400, detail: 'not JSON' })
          return
        }
        const requestId = typeof msg.id === 'string' ? msg.id : undefined
        if (msg['@type'] === 'Request') {
          try {
            const req = parseRequest(msg, limits, capabilities)
            const session = sessionObject(principal, base)
            const response = await dispatch(req, {
              methods,
              capabilities,
              limits,
              principal,
              log,
              signal: undefined,
              sessionState: () => session.state,
            })
            send({ '@type': 'Response', ...(requestId ? { requestId } : {}), ...response })
          } catch (err) {
            // parseRequest throws only RequestError; dispatch reports method failures inside the response
            const e = err as RequestError
            send({ '@type': 'RequestError', ...(requestId ? { requestId } : {}), ...e.toJSON() })
          }
        } else if (msg['@type'] === 'WebSocketPushEnable') {
          unsubscribe?.()
          const types = Array.isArray(msg.dataTypes) ? (msg.dataTypes as string[]) : null
          const initial = typeof msg.pushState === 'string' ? known.get(msg.pushState) : undefined
          const all: Record<string, TypeState> = { ...(initial ?? {}) }
          unsubscribe = await hub.subscribe(
            [principal.accountId],
            types,
            (changed) => {
              for (const [id, s] of Object.entries(changed)) all[id] = { ...(all[id] ?? {}), ...s }
              const state = pushState(all)
              known.set(state, structuredClone(all))
              send({ '@type': 'StateChange', changed, pushState: state })
            },
            initial,
          )
        } else if (msg['@type'] === 'WebSocketPushDisable') {
          unsubscribe?.()
          unsubscribe = null
        } else
          send({
            '@type': 'RequestError',
            type: 'urn:ietf:params:jmap:error:notRequest',
            status: 400,
            detail: 'unknown message type',
            ...(requestId ? { requestId } : {}),
          })
      }
      queue = queue.then(handle).catch((err) => log.error('websocket message failed', err as Error))
    })
    ws.on('close', () => {
      unsubscribe?.()
      channels.delete(end)
      log.info('websocket closed')
    })
  }

  return {
    methods,
    capabilities,
    handle,
    call,
    upgrade,
    stats: () => ({ accounts: accounts.size, channels: channels.size }),
    calendarNotification: async (principal, n) => recordCalendarEventNotification(await openAccount(principal), n),
    async close() {
      if (closed) return
      closed = true
      for (const end of [...channels]) end()
      webPush.close()
      hub.close()
      for (const a of accounts.values()) await a.store.close()
      accounts.clear()
    },
  }
}
