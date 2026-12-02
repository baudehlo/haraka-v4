import { schema } from '@haraka/config'
import { type DirectoryBackend, directoryServiceRef } from '@haraka/auth'
import type { Cancellable } from '@haraka/core'
import type { HarakaService, HttpMount, ServiceContext, ServiceFactory } from 'haraka'
import { autodiscoverError, autodiscoverXml, OUTLOOK_SCHEMA, parsePoxRequest } from './autodiscover.ts'
import {
  type AutoconfigConfig,
  autoconfigConfigShape,
  type ClientSettings,
  clientSettings,
  parseAddress,
} from './config.ts'
import { mobileconfig } from './mobileconfig.ts'
import { mozillaConfig } from './mozilla.ts'
import { mtaStsPolicy } from './mta-sts.ts'

/** Which mail domains this server answers for; absent = every domain. */
export type DomainCheck = (domain: string, signal: Cancellable) => Promise<boolean>

export interface AutoconfigOptions {
  /** Default: the directory's domains (local or alias) when a directory is installed, else every domain. */
  readonly domains?: DomainCheck
}

export function directoryDomains(dir: DirectoryBackend): DomainCheck {
  return async (domain, signal) => {
    const d = await dir.domain(domain, signal)
    return d !== null && d.kind !== 'relay'
  }
}

const MAX_POX_BYTES = 64 * 1024

const text = (body: string, type: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', ...extra },
  })
/** Malformed percent-encoding is an address that matches nothing (404), not a thrown 500. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return ''
  }
}

const notFound = () => text('not found\n', 'text/plain; charset=utf-8', 404)
const XML = 'application/xml; charset=utf-8'

async function readLimited(request: Request): Promise<string | null> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_POX_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** The host name of the request without a client-config label (`autoconfig.`, `autodiscover.`, `mta-sts.`). */
export function domainOfHost(request: Request, label: string): string {
  const host = new URL(request.url).hostname.toLowerCase()
  return host.startsWith(`${label}.`) ? host.slice(label.length + 1) : host
}

/** The routes, over settings read at each request (autoconfig.ini hot-reloads). */
export function autoconfigMounts(settings: () => ClientSettings, opts: AutoconfigOptions = {}): HttpMount[] {
  const known = async (domain: string, signal: Cancellable) => (opts.domains ? opts.domains(domain, signal) : true)

  const mozilla: HttpMount['handle'] = async (request, signal) => {
    if (request.method !== 'GET') return text('method not allowed\n', 'text/plain', 405, { allow: 'GET' })
    const given = new URL(request.url).searchParams.get('emailaddress')
    const domain = given === null ? domainOfHost(request, 'autoconfig') : parseAddress(given)?.domain
    if (!domain || !(await known(domain, signal))) return notFound()
    return text(mozillaConfig(settings(), domain), XML)
  }

  const autodiscover: HttpMount['handle'] = async (request, signal) => {
    const url = new URL(request.url)
    const path = url.pathname.toLowerCase()
    if (path.startsWith('/autodiscover/autodiscover.json')) {
      const email = safeDecode(path.split('/')[4] ?? '') || url.searchParams.get('Email')
      const address = parseAddress(email)
      if (!address || !(await known(address.domain, signal))) return notFound()
      const proto = url.searchParams.get('Protocol') ?? ''
      if (proto.toLowerCase() !== 'autodiscoverv1')
        return Response.json(
          { ErrorCode: 'InvalidProtocol', ErrorMessage: `The given protocol value '${proto}' is invalid.` },
          { status: 400 },
        )
      return Response.json({
        Protocol: 'AutodiscoverV1',
        Url: `https://${settings().host}/autodiscover/autodiscover.xml`,
      })
    }
    if (path !== '/autodiscover/autodiscover.xml') return notFound()
    if (request.method === 'GET') return text(autodiscoverError(600, 'Invalid Request'), XML)
    if (request.method !== 'POST') return text('method not allowed\n', 'text/plain', 405, { allow: 'GET, POST' })
    const body = await readLimited(request)
    if (body === null) return text('request too large\n', 'text/plain', 413)
    const pox = parsePoxRequest(body)
    if (pox.schema !== null && pox.schema !== OUTLOOK_SCHEMA)
      return text(autodiscoverError(601, 'Provider is not available'), XML)
    const address = parseAddress(pox.email)
    if (!address || !(await known(address.domain, signal))) return text(autodiscoverError(600, 'Invalid Request'), XML)
    return text(autodiscoverXml(settings(), `${address.local}@${address.domain}`), XML)
  }

  const mtaSts: HttpMount['handle'] = async (request, signal) => {
    if (request.method !== 'GET') return text('method not allowed\n', 'text/plain', 405, { allow: 'GET' })
    const policy = mtaStsPolicy(settings().mtaSts)
    if (policy === null || !(await known(domainOfHost(request, 'mta-sts'), signal))) return notFound()
    return text(policy, 'text/plain; charset=utf-8')
  }

  const apple: HttpMount['handle'] = async (request, signal) => {
    if (request.method !== 'GET') return text('method not allowed\n', 'text/plain', 405, { allow: 'GET' })
    const address = parseAddress(new URL(request.url).searchParams.get('email'))
    if (!address || !(await known(address.domain, signal))) return notFound()
    const email = `${address.local}@${address.domain}`
    const profile = mobileconfig(settings(), email)
    if (profile === null) return notFound()
    return text(profile, 'application/x-apple-aspen-config', 200, {
      'content-disposition': `attachment; filename="${address.domain}.mobileconfig"`,
    })
  }

  const mount = (prefix: string, handle: HttpMount['handle']): HttpMount => ({ prefix, auth: 'none', handle })
  return [
    mount('/.well-known/autoconfig/mail/config-v1.1.xml', mozilla),
    mount('/mail/config-v1.1.xml', mozilla),
    mount('/autodiscover', autodiscover),
    mount('/Autodiscover', autodiscover),
    mount('/AutoDiscover', autodiscover),
    mount('/.well-known/mta-sts.txt', mtaSts),
    mount('/mobileconfig', apple),
  ]
}

/** Loads autoconfig.ini (hot reload) and resolves it against config/me. */
export async function loadClientSettings(ctx: Pick<ServiceContext, 'config' | 'me'>): Promise<() => ClientSettings> {
  const handle = await ctx.config.load('autoconfig.ini', schema(autoconfigConfigShape))
  let current = clientSettings(handle.current().value as AutoconfigConfig, ctx.me)
  handle.subscribe((next) => {
    current = clientSettings(next.value as AutoconfigConfig, ctx.me)
  })
  return () => current
}

/** Client autoconfiguration on the shared HTTP listener, all `auth: none` (docs/s-admin/DECISIONS.md). */
export function autoconfigService(opts: AutoconfigOptions = {}): ServiceFactory {
  return async (ctx: ServiceContext): Promise<HarakaService> => {
    const settings = await loadClientSettings(ctx)
    const dir = ctx.services.find(directoryServiceRef)
    const domains = opts.domains ?? (dir ? directoryDomains(dir) : undefined)
    return { name: 'autoconfig', http: autoconfigMounts(settings, domains ? { domains } : {}) }
  }
}

export const service: ServiceFactory = autoconfigService()
