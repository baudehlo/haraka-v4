import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { schema } from '@haraka/config'
import type { HarakaService, HttpMount, ServiceContext, ServiceFactory } from 'haraka'
import { appCsp, type RuntimeConfig, runtimeConfig, type WebmailConfig, webmailConfigShape } from './config.ts'
import { type Asset, asset, assetName, loadAssets, pickEncoding } from './static.ts'

export const DEFAULT_ASSETS = fileURLToPath(new URL('../ui-dist/', import.meta.url))

export interface WebmailServiceOptions {
  /** Default `/webmail`. */
  readonly prefix?: string
  /**
   * Build the app at start when the assets directory has no index.html or is older than the app's sources. Needs esbuild (a dev dependency), so it
   * suits a repository checkout; an installed package ships the built app. Default true for the package's own
   * `ui-dist`, false for a configured directory.
   */
  readonly build?: boolean
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
} as const

/**
 * The webmail as a service (docs/decisions N3): one HTTP mount serving the built single-page app and its runtime
 * config, without authentication. The app signs in through the auth endpoints and talks only JMAP.
 */
export function webmailService(opts: WebmailServiceOptions = {}): ServiceFactory {
  return async (ctx: ServiceContext): Promise<HarakaService> => {
    const prefix = (opts.prefix ?? '/webmail').replace(/\/+$/, '')
    const handle = await ctx.config.load('webmail.ini', schema(webmailConfigShape))
    const log = ctx.log.child({ scope: 'boot', origin: 'webmail' })
    let config = handle.current().value as WebmailConfig
    let configAsset = asset('config.json', configBody(runtimeConfig(config)))
    handle.subscribe((next) => {
      config = next.value as WebmailConfig
      configAsset = asset('config.json', configBody(runtimeConfig(config)))
    })
    const dir = config.main.assets === '' ? DEFAULT_ASSETS : path.resolve(config.main.assets)
    const build = opts.build ?? dir === DEFAULT_ASSETS
    let assets = new Map<string, Asset>()
    let problem: string | undefined = 'not started'

    const mount: HttpMount = {
      prefix,
      auth: 'none',
      handle: async (request) => serve(request),
    }

    function headers(extra: Record<string, string>): Headers {
      return new Headers({ ...SECURITY_HEADERS, 'content-security-policy': appCsp(config), ...extra })
    }

    function serve(request: Request): Response {
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response('method not allowed', { status: 405, headers: headers({ allow: 'GET, HEAD' }) })
      const url = new URL(request.url)
      if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`))
        return new Response('not found', { status: 404, headers: headers({ 'content-type': 'text/plain' }) })
      const rest = url.pathname.slice(prefix.length)
      if (rest === '')
        return new Response(null, { status: 308, headers: headers({ location: `${prefix}/${url.search}` }) })
      const name = assetName(rest)
      if (name === undefined)
        return new Response('bad path', { status: 400, headers: headers({ 'content-type': 'text/plain' }) })
      if (problem !== undefined && name !== 'config.json')
        return new Response(`webmail unavailable: ${problem}\n`, {
          status: 503,
          headers: headers({ 'content-type': 'text/plain; charset=utf-8', 'retry-after': '5' }),
        })
      const a = name === 'config.json' ? configAsset : assets.get(name)
      if (a === undefined)
        return new Response('not found', { status: 404, headers: headers({ 'content-type': 'text/plain' }) })
      const common = {
        'content-type': a.type,
        etag: a.etag,
        vary: 'accept-encoding',
        'cache-control': a.immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      }
      const inm = request.headers.get('if-none-match')
      if (inm?.split(',').some((t) => t.trim().replace(/^W\//, '') === a.etag))
        return new Response(null, { status: 304, headers: headers(common) })
      const encoding = pickEncoding(request.headers.get('accept-encoding'), a)
      const body = encoding === undefined ? a.body : (a[encoding] as Uint8Array)
      return new Response(request.method === 'HEAD' ? null : (body as Uint8Array<ArrayBuffer>), {
        status: 200,
        headers: headers({
          ...common,
          'content-length': String(body.length),
          ...(encoding ? { 'content-encoding': encoding } : {}),
        }),
      })
    }

    return {
      name: 'webmail',
      http: [mount],
      start: async () => {
        const missing = !existsSync(path.join(dir, 'index.html'))
        if (missing && !build) {
          problem = `no index.html in ${dir}`
          log.error(`webmail: ${problem}`)
          return
        }
        if (build) {
          const { buildUi, uiIsStale } = await import('./build.ts')
          // a checkout keeps ui-dist across pulls, so rebuild when the sources are newer
          if (missing || (await uiIsStale(dir))) {
            log.info(`webmail: building the app into ${dir}`)
            try {
              await buildUi({ outDir: dir })
            } catch (err) {
              problem = `the app is not built and building it failed (${(err as Error).message}); run npm run build:ui -w @haraka/webmail`
              log.error(`webmail: ${problem}`)
              return
            }
          }
        }
        assets = await loadAssets(dir)
        problem = undefined
        log.info(`webmail: serving ${assets.size} files from ${dir} at ${prefix}/`)
      },
      health: () => [
        { name: 'webmail', ok: problem === undefined, ...(problem === undefined ? {} : { detail: problem }) },
      ],
    }
  }
}

const configBody = (c: RuntimeConfig): Uint8Array => new TextEncoder().encode(JSON.stringify(c))
