import { isIP } from 'node:net'
import {
  type Cancellable,
  type DnsAnswer,
  type DnsRecordMap,
  type DnsRecordType,
  type DnsResolver,
  HarakaError,
} from '@haraka/core'
import type { DnsRecord } from './records.ts'
import { type PublicFetchOptions, publicFetch, readLimitedText } from '@haraka/core/public-net'

export type CheckStatus = 'ok' | 'missing' | 'wrong' | 'warn' | 'error'

export interface DoctorCheck {
  readonly id: string
  readonly status: CheckStatus
  readonly expected?: DnsRecord
  readonly found: readonly string[]
  readonly message: string
  /** A failure of a required record or of reverse DNS makes the report fail. */
  readonly required: boolean
}

export interface DoctorReport {
  readonly domain: string
  readonly checkedAt: string
  readonly ok: boolean
  readonly checks: readonly DoctorCheck[]
}

export interface DoctorInputs {
  readonly domain: string
  readonly records: readonly DnsRecord[]
  /** The MX host names that are this server, for reverse DNS. */
  readonly mxHosts: readonly string[]
  readonly addresses: readonly string[]
  /** The MTA-STS policy this server serves; null when MTA-STS is off. */
  readonly mtaStsPolicy: string | null
  /** The CalDAV/CardDAV context URL; its host's `/.well-known/caldav|carddav` must redirect there (RFC 6764 §5). */
  readonly davUrl?: string | null
}

/**
 * Fetches `https://mta-sts.<domain>/.well-known/mta-sts.txt`; null for any failure but an answer body. `body` is null
 * when the policy is larger than 64 KiB.
 */
export type PolicyFetcher = (
  url: string,
  signal: Cancellable,
) => Promise<{ status: number; body: string | null } | null>

/** Requests a URL without following redirects; null when there is no HTTPS answer. */
export type RedirectFetcher = (
  url: string,
  signal: Cancellable,
) => Promise<{ status: number; location: string | null } | null>

export interface DoctorOptions {
  readonly dns: DnsResolver
  readonly fetchPolicy?: PolicyFetcher
  readonly fetchRedirect?: RedirectFetcher
  readonly timeoutMs?: number
  readonly now?: () => number
}

const FAILING = new Set<CheckStatus>(['missing', 'wrong', 'error'])
const lower = (s: string) => s.toLowerCase().replace(/\.$/, '')

/** `v=DKIM1; k=rsa; p=…` → tags; names lower-cased, values trimmed, whitespace inside `p=` removed. */
export function tags(txt: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of txt.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const k = part.slice(0, eq).trim().toLowerCase()
    const v = part.slice(eq + 1).trim()
    out.set(k, k === 'p' ? v.replace(/\s+/g, '') : v)
  }
  return out
}

/** The PTR name of an address (RFC 1035 §3.5, RFC 3596 §2.5). */
export function reverseName(ip: string): string {
  if (isIP(ip) === 4) return `${ip.split('.').reverse().join('.')}.in-addr.arpa`
  const [head = '', tail = ''] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  return `${[...groups.map((g) => g.padStart(4, '0')).join('')].reverse().join('.')}.ip6.arpa`
}

const MAX_POLICY_BYTES = 65_536

/**
 * The host is `mta-sts.<domain>` for a domain the request names: public addresses only, no redirects, 64 KiB cap.
 * `allow` adds non-public CIDRs (tests on loopback).
 */
export const policyFetcher =
  (allow: PublicFetchOptions = {}): PolicyFetcher =>
  async (url, signal) => {
    const res = await publicFetch(url, { signal: signal as AbortSignal }, allow).catch(() => null)
    if (res === null) return null
    try {
      return { status: res.status, body: await readLimitedText(res, MAX_POLICY_BYTES, signal) }
    } catch (err) {
      return err instanceof HarakaError && err.code === 'RESPONSE_TOO_LARGE' ? { status: res.status, body: null } : null
    }
  }

export const defaultFetchPolicy = policyFetcher()

export const defaultFetchRedirect: RedirectFetcher = async (url, signal) => {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: signal as AbortSignal })
    await res.body?.cancel()
    return { status: res.status, location: res.headers.get('location') }
  } catch {
    return null
  }
}

const normPolicy = (p: string) =>
  p
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/(?<!\s)\s*:\s*/, ': '))
    .filter(Boolean)
    .sort()
    .join('\n')

/** Resolves each record and the reverse DNS of this server, and says what is wrong and what to do. */
export async function runDoctor(
  inputs: DoctorInputs,
  opts: DoctorOptions,
  signal?: Cancellable,
): Promise<DoctorReport> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 5000)
  const sig = signal ? AbortSignal.any([signal as AbortSignal, timeout]) : timeout
  const q = <K extends DnsRecordType>(name: string, type: K): Promise<DnsAnswer<DnsRecordMap[K]>> =>
    opts.dns.resolve(name, type, sig)

  const check = async (r: DnsRecord): Promise<DoctorCheck> => {
    const base = { id: r.id, expected: r, required: r.required }
    try {
      return { ...base, ...(await checkRecord(r, q)) }
    } catch (err) {
      const e = err as Error & { code?: string }
      if (r.type === 'TLSA' && e.code === 'DNS_UNSUPPORTED')
        return { ...base, status: 'warn', found: [], message: `Cannot check TLSA here: ${e.message}` }
      return { ...base, status: 'error', found: [], message: `Lookup failed: ${e.message}` }
    }
  }

  const ptr = async (ip: string): Promise<DoctorCheck> => {
    const base = { id: `ptr:${ip}`, required: true }
    try {
      const names = (await q(reverseName(ip), 'PTR')).records.map(lower)
      if (names.length === 0)
        return {
          ...base,
          status: 'missing',
          found: [],
          message: `Ask the owner of ${ip} to set its PTR to ${inputs.mxHosts[0]}`,
        }
      const ours = names.find((n) => inputs.mxHosts.includes(n))
      if (!ours)
        return {
          ...base,
          status: 'wrong',
          found: names,
          message: `${ip} points back to ${names.join(', ')}; receivers expect ${inputs.mxHosts[0]} (EHLO name)`,
        }
      const forward = await q(ours, isIP(ip) === 4 ? 'A' : 'AAAA')
      if (!forward.records.includes(ip))
        return { ...base, status: 'wrong', found: names, message: `${ours} does not resolve back to ${ip} (FCrDNS)` }
      return { ...base, status: 'ok', found: names, message: '' }
    } catch (err) {
      return { ...base, status: 'error', found: [], message: `Lookup failed: ${(err as Error).message}` }
    }
  }

  const policy = async (): Promise<DoctorCheck> => {
    const base = { id: 'mta-sts-policy', required: false }
    const url = `https://mta-sts.${inputs.domain}/.well-known/mta-sts.txt`
    const got = await (opts.fetchPolicy ?? defaultFetchPolicy)(url, sig)
    if (got === null)
      return { ...base, status: 'error', found: [], message: `${url} is not reachable over verified HTTPS` }
    if (got.status !== 200) return { ...base, status: 'wrong', found: [], message: `${url} answered ${got.status}` }
    if (got.body === null)
      return { ...base, status: 'wrong', found: [], message: `${url} serves a policy larger than 64 KiB` }
    if (normPolicy(got.body) !== normPolicy(inputs.mtaStsPolicy as string))
      return { ...base, status: 'wrong', found: [got.body], message: `${url} serves a different policy` }
    return { ...base, status: 'ok', found: [got.body], message: '' }
  }

  const wellKnown = async (kind: 'caldav' | 'carddav', davUrl: string): Promise<DoctorCheck> => {
    const base = { id: `well-known:${kind}`, required: false }
    const url = new URL(`/.well-known/${kind}`, davUrl).href
    const got = await (opts.fetchRedirect ?? defaultFetchRedirect)(url, sig)
    if (got === null)
      return { ...base, status: 'error', found: [], message: `${url} is not reachable over verified HTTPS` }
    const target = got.location === null ? null : new URL(got.location, url).href
    const found = target === null ? [] : [target]
    if (got.status < 300 || got.status > 399 || target === null)
      return {
        ...base,
        status: 'wrong',
        found,
        message: `${url} answered ${got.status}; it must redirect to ${davUrl}`,
      }
    if (target !== davUrl)
      return { ...base, status: 'wrong', found, message: `${url} redirects to ${target}; expected ${davUrl}` }
    return { ...base, status: 'ok', found, message: '' }
  }

  const davUrl = inputs.davUrl ?? null
  const checks = await Promise.all([
    ...inputs.records.map(check),
    ...inputs.addresses.map(ptr),
    ...(inputs.mtaStsPolicy === null ? [] : [policy()]),
    ...(davUrl === null ? [] : [wellKnown('caldav', davUrl), wellKnown('carddav', davUrl)]),
  ])
  return {
    domain: inputs.domain,
    checkedAt: new Date((opts.now ?? Date.now)()).toISOString(),
    ok: !checks.some((c) => c.required && FAILING.has(c.status)),
    checks,
  }
}

type Query = <K extends DnsRecordType>(name: string, type: K) => Promise<DnsAnswer<DnsRecordMap[K]>>
type Result = Pick<DoctorCheck, 'status' | 'found' | 'message'>

const ok = (found: readonly string[]): Result => ({ status: 'ok', found, message: '' })
const missing = (r: DnsRecord, found: readonly string[] = []): Result => ({
  status: 'missing',
  found,
  message: `Publish ${r.type} ${r.name} ${r.value}`,
})

async function checkRecord(r: DnsRecord, q: Query): Promise<Result> {
  switch (r.type) {
    case 'MX':
      return checkMx(r, (await q(r.name, 'MX')).records)
    case 'A':
    case 'AAAA': {
      const found = (await q(r.name, r.type)).records
      return found.includes(r.value) ? ok(found) : found.length ? wrong(r, found) : missing(r)
    }
    case 'TXT':
      return checkTxt(r, (await q(r.name, 'TXT')).records)
    case 'CNAME':
      return checkCname(r, q)
    case 'SRV': {
      const found = (await q(r.name, 'SRV')).records.map(
        (s) => `${s.priority} ${s.weight} ${s.port} ${lower(s.name) || '.'}`,
      )
      const [, , port, target] = r.value.split(' ')
      return found.some((f) => f.endsWith(` ${port} ${target}`))
        ? ok(found)
        : found.length
          ? wrong(r, found)
          : missing(r)
    }
    case 'TLSA': {
      const answer = await q(r.name, 'TLSA')
      const found = answer.records.map(
        (t) => `${t.usage} ${t.selector} ${t.matchingType} ${Buffer.from(t.data).toString('hex')}`,
      )
      if (!found.includes(r.value)) return found.length ? wrong(r, found) : missing(r)
      return answer.authenticated
        ? ok(found)
        : { status: 'warn', found, message: 'Published, but the answer was not DNSSEC-validated; DANE needs DNSSEC' }
    }
  }
}

const wrong = (r: DnsRecord, found: readonly string[], why = ''): Result => ({
  status: 'wrong',
  found,
  message: `${why || `${r.name} has ${found.join(', ')}`}; expected ${r.value}`,
})

function checkMx(r: DnsRecord, records: readonly { exchange: string; priority: number }[]): Result {
  const found = records.map((m) => `${m.priority} ${lower(m.exchange)}`)
  const host = r.value.split(' ')[1] as string
  if (found.length === 0) return missing(r)
  if (!found.some((f) => f.endsWith(` ${host}`)))
    return wrong(r, found, `Mail for ${r.name} goes to ${found.join(', ')}`)
  return ok(found)
}

async function checkCname(r: DnsRecord, q: Query): Promise<Result> {
  const cname = (await q(r.name, 'CNAME')).records.map(lower)
  if (cname.includes(lower(r.value))) return ok(cname)
  if (cname.length) return wrong(r, cname)
  // an A record with the same addresses as the target works as well as the CNAME
  const [own, target] = await Promise.all([q(r.name, 'A'), q(r.value, 'A')])
  if (own.records.length && own.records.every((a) => target.records.includes(a))) return ok(own.records)
  return own.records.length ? wrong(r, own.records) : missing(r)
}

function checkTxt(r: DnsRecord, records: readonly string[]): Result {
  if (r.value.startsWith('path=')) {
    const paths = records.filter((t) => t.trim().startsWith('path='))
    if (paths.length === 0) return missing(r, records)
    return paths.some((t) => t.trim() === r.value) ? ok(paths) : wrong(r, paths, 'The context path differs')
  }
  const kind = r.value.slice(0, r.value.indexOf(';') < 0 ? r.value.indexOf(' ') : r.value.indexOf(';')).trim()
  const prefix = kind.toLowerCase()
  const mine = records.filter((t) => t.trim().toLowerCase().startsWith(prefix))
  if (mine.length === 0) return missing(r, records)
  if (mine.length > 1)
    return wrong(r, mine, `${mine.length} ${kind} records at ${r.name} (receivers treat that as an error)`)
  const txt = mine[0] as string
  if (prefix === 'v=spf1') return checkSpf(r, txt)
  const want = tags(r.value)
  const have = tags(txt)
  switch (prefix) {
    case 'v=dkim1':
      if (have.get('p') !== want.get('p')) return wrong(r, mine, 'The published DKIM key is a different key')
      if ((have.get('k') ?? 'rsa') !== want.get('k')) return wrong(r, mine, 'The published key type differs')
      return ok(mine)
    case 'v=dmarc1': {
      const p = have.get('p')
      if (!p || !['none', 'quarantine', 'reject'].includes(p)) return wrong(r, mine, 'DMARC record without a valid p=')
      if (p === 'none')
        return {
          status: 'warn',
          found: mine,
          message: 'p=none only monitors; raise it to quarantine once reports are clean',
        }
      return ok(mine)
    }
    case 'v=stsv1':
      return have.get('id') === want.get('id')
        ? ok(mine)
        : wrong(r, mine, 'The MTA-STS id is stale, so senders keep the old policy')
    default:
      return have.get('rua') ? ok(mine) : wrong(r, mine, 'No rua= report address')
  }
}

function checkSpf(r: DnsRecord, txt: string): Result {
  const terms = txt.toLowerCase().split(/\s+/).slice(1)
  const found = [txt]
  if (terms.some((t) => t === 'all' || t === '+all')) return wrong(r, found, 'SPF allows every host (+all)')
  const wanted = r.value
    .toLowerCase()
    .split(/\s+/)
    .slice(1, -1)
    .filter((t) => !t.startsWith('include:'))
  if (wanted.every((t) => terms.includes(t))) return ok(found)
  if (terms.some((t) => /^(?:include:|redirect=)/.test(t)))
    return { status: 'warn', found, message: `SPF uses include/redirect; make sure it covers ${wanted.join(' ')}` }
  return wrong(r, found, 'SPF does not list this server')
}
