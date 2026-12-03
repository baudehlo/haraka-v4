import type { QueueId } from '@haraka/core'
import type { QueueFilter, QueueStore } from '@haraka/queue'
import type { AdminRoute, Explanation, HealthReport } from './server.ts'
import type { HttpMount } from './service.ts'

export interface AdminCore {
  health(): HealthReport
  metrics(): string | Promise<string>
  explain(id: string): Promise<Explanation | null>
  queue(): QueueStore | undefined
}

const json = (body: unknown, status = 200) =>
  new Response(`${JSON.stringify(body, null, 2)}\n`, {
    status,
    headers: { 'content-type': 'application/json' },
  })

const notFound = () => json({ error: 'not found' }, 404)

/** Compiles `/queue/:id` into a matcher of path params. */
function compile(path: string): (p: string) => Record<string, string> | null {
  const names: string[] = []
  const re = new RegExp(
    `^${path.replace(/\/+$/, '').replace(/:(\w+)/g, (_m, n: string) => {
      names.push(n)
      return '([^/]+)'
    })}/?$`,
  )
  return (p) => {
    const m = re.exec(p)
    if (m === null) return null
    try {
      return Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1] as string)]))
    } catch {
      return null
    }
  }
}

const QUEUE_STATES = new Set(['ready', 'deferred', 'leased', 'quarantined'])

function queueFilter(url: URL): QueueFilter {
  const q = url.searchParams
  const state = q.get('state')
  const olderThan = q.get('older_than')
  return {
    ...(q.get('class') && { class: q.get('class') as string }),
    ...(q.get('domain') && { domain: q.get('domain') as string }),
    ...(q.get('from') && { from: q.get('from') as string }),
    ...(q.get('rcpt') && { rcpt: q.get('rcpt') as string }),
    ...(state !== null && QUEUE_STATES.has(state) && { state: state as QueueFilter['state'] }),
    ...(olderThan !== null && { olderThan: Number(olderThan) }),
  }
}

/**
 * The admin API core under /api/v1 (00 §3.2.9, §7): health, Prometheus metrics, queue operations and `explain`.
 * Plugins and services add routes through `adminRoutesExtensionPoint`; livez/readyz and metrics skip the operator
 * check so probes and scrapers need no token.
 */
export function adminCoreRoutes(core: AdminCore): AdminRoute[] {
  const queue = () => core.queue()
  const withQueue = (fn: (q: QueueStore) => Promise<Response>) => async () => {
    const q = queue()
    return q === undefined ? json({ error: 'no queue store' }, 503) : fn(q)
  }
  return [
    {
      method: 'GET',
      path: '/livez',
      scope: 'operator',
      handle: () => json({ live: core.health().live }, core.health().live ? 200 : 503),
    },
    {
      method: 'GET',
      path: '/readyz',
      scope: 'operator',
      handle: () => {
        const h = core.health()
        return json(h, h.ready ? 200 : 503)
      },
    },
    {
      method: 'GET',
      path: '/metrics',
      scope: 'operator',
      handle: async () =>
        new Response(await core.metrics(), { headers: { 'content-type': 'text/plain; version=0.0.4' } }),
    },
    {
      method: 'GET',
      path: '/explain/:id',
      scope: 'operator',
      handle: async (_req, p) => {
        const e = await core.explain(p.id as string)
        return e === null ? notFound() : json(e)
      },
    },
    {
      method: 'GET',
      path: '/queue',
      scope: 'operator',
      handle: (req) =>
        withQueue(async (q) => {
          const url = new URL(req.url)
          const limit = Math.min(Number(url.searchParams.get('limit')) || 100, 1000)
          const cursor = url.searchParams.get('cursor')
          return json(await q.list(queueFilter(url), cursor === null ? { limit } : { limit, cursor }))
        })(),
    },
    {
      method: 'GET',
      path: '/queue/stats',
      scope: 'operator',
      handle: withQueue(async (q) => {
        const s = await q.stats()
        return json({ ...s, byClass: Object.fromEntries(s.byClass) })
      }),
    },
    {
      method: 'GET',
      path: '/queue/:id',
      scope: 'operator',
      handle: (_req, p) =>
        withQueue(async (q) => {
          const item = await q.get(p.id as QueueId)
          return item === null ? notFound() : json(item)
        })(),
    },
    {
      method: 'POST',
      path: '/queue/retry',
      scope: 'operator',
      handle: (req) => withQueue(async (q) => json({ retried: await q.retryNow(queueFilter(new URL(req.url))) }))(),
    },
    {
      method: 'DELETE',
      path: '/queue/:id',
      scope: 'operator',
      handle: (_req, p) =>
        withQueue(async (q) => ((await q.remove(p.id as QueueId)) ? json({ removed: true }) : notFound()))(),
    },
    {
      method: 'POST',
      path: '/queue/suspend',
      scope: 'operator',
      handle: (req) =>
        withQueue(async (q) => {
          const body = (await req.json()) as { class?: string; domain?: string; until?: number | null }
          if (typeof body.domain !== 'string') return json({ error: 'domain required' }, 400)
          await q.suspend({ class: body.class ?? 'remote', domain: body.domain }, body.until ?? null)
          return json({ suspended: true })
        })(),
    },
  ]
}

/** Routes → the one `/api/v1` HttpMount. */
export function adminMount(routes: () => readonly AdminRoute[]): HttpMount {
  const compiled = new WeakMap<AdminRoute, (p: string) => Record<string, string> | null>()
  const dispatch = async (request: Request) => {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^\/api\/v1/, '') || '/'
    let methodMismatch = false
    for (const route of routes()) {
      let match = compiled.get(route)
      if (match === undefined) {
        match = compile(route.path)
        compiled.set(route, match)
      }
      const params = match(path)
      if (params === null) continue
      if (route.method !== request.method) {
        methodMismatch = true
        continue
      }
      return route.handle(request, params)
    }
    return methodMismatch ? json({ error: 'method not allowed' }, 405) : notFound()
  }
  return { prefix: '/api/v1', auth: 'operator', handle: dispatch }
}

/** Probes and the scrape need no operator credentials. */
export const PROBES = new Set(['/api/v1/livez', '/api/v1/readyz', '/api/v1/metrics'])
