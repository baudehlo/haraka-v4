import { generateKeyPairSync } from 'node:crypto'
import { directoryServiceRef } from '@haraka/auth'
import { webAuthServiceRef } from '@haraka/auth'
import { dnsServiceRef } from '@haraka/core'
import type { HarakaService, ServiceContext } from 'haraka'

/**
 * A stand-in for `@haraka/onboard` implementing docs/s-admin/api.md, until the real package lands on branch s-admin.
 * Listed in config/services by path. DNS lookups go through the server's `dnsServiceRef` (the test zone in tests).
 */
type RecordType = 'MX' | 'TXT' | 'CNAME' | 'SRV'
interface DnsRecord {
  id: string
  type: RecordType
  name: string
  value: string
  ttl: number
  purpose: string
  required: boolean
}
interface Key {
  selector: string
  algorithm: 'rsa-sha256' | 'ed25519-sha256'
  bits?: number
  state: 'active' | 'pending' | 'retired'
  createdAt: string
  record: DnsRecord
}
interface Order {
  id: string
  names: string[]
  status: 'pending' | 'ready' | 'valid' | 'invalid'
  error?: string
  createdAt: string
}

const problem = (status: number, type: string, detail?: string) =>
  new Response(JSON.stringify({ type, status, ...(detail ? { detail } : {}) }), {
    status,
    headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
  })
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export function service(ctx: ServiceContext): HarakaService {
  const log = ctx.log.child({ scope: 'admin', origin: 'onboard-fixture' })
  const keys = new Map<string, Key[]>()
  const orders = new Map<string, Order>()
  const certificates: { names: string[]; notAfter: string; issuer: string; source: 'acme' | 'file' }[] = []
  const me = ctx.me

  function records(domain: string): DnsRecord[] {
    const r = (id: string, type: RecordType, name: string, value: string, purpose: string, required: boolean) => ({
      id,
      type,
      name,
      value,
      ttl: 3600,
      purpose,
      required,
    })
    return [
      r('mx', 'MX', domain, `10 ${me}`, 'Where other servers deliver mail for the domain', true),
      r('spf', 'TXT', domain, 'v=spf1 mx -all', 'Which hosts may send as the domain (SPF)', true),
      ...(keys.get(domain) ?? [])
        .filter((k) => k.state !== 'retired')
        .map((k) => ({ ...k.record, required: k.state === 'active' })),
      r('dmarc', 'TXT', `_dmarc.${domain}`, `v=DMARC1; p=quarantine; rua=mailto:postmaster@${domain}`, 'DMARC policy', true),
      r('mta-sts', 'TXT', `_mta-sts.${domain}`, 'v=STSv1; id=20261129', 'MTA-STS policy version', false),
      r('tls-rpt', 'TXT', `_smtp._tls.${domain}`, `v=TLSRPTv1; rua=mailto:postmaster@${domain}`, 'TLS reports', false),
      r('autoconfig', 'CNAME', `autoconfig.${domain}`, me, 'Mail client autoconfiguration', false),
      r('srv:submissions', 'SRV', `_submissions._tcp.${domain}`, `0 1 465 ${me}`, 'Submission over TLS', false),
      r('srv:imaps', 'SRV', `_imaps._tcp.${domain}`, `0 1 993 ${me}`, 'IMAP over TLS', false),
    ]
  }

  async function found(rec: DnsRecord): Promise<string[]> {
    const answer = await ctx.services.get(dnsServiceRef).resolve(rec.name, rec.type)
    return answer.records.map((v) => {
      if (typeof v === 'string') return v
      const o = v as { priority: number; exchange?: string; weight?: number; port?: number; name?: string }
      return o.exchange !== undefined ? `${o.priority} ${o.exchange}` : `${o.priority} ${o.weight} ${o.port} ${o.name}`
    })
  }

  async function doctor(domain: string) {
    const checks = []
    for (const rec of records(domain)) {
      try {
        const values = await found(rec)
        const norm = (s: string) => s.toLowerCase().replace(/\.$/, '').replace(/\s+/g, ' ')
        const status = values.some((v) => norm(v) === norm(rec.value)) ? 'ok' : values.length ? 'wrong' : 'missing'
        const message =
          status === 'ok'
            ? ''
            : status === 'missing'
              ? `Publish ${rec.type} ${rec.name}.`
              : `${rec.name} has ${values.join(', ')}; expected ${rec.value}.`
        checks.push({ id: rec.id, status: status === 'ok' || rec.required ? status : 'warn', expected: rec, found: values, message })
      } catch (err) {
        checks.push({ id: rec.id, status: 'error', expected: rec, found: [], message: (err as Error).message })
      }
    }
    const ok = checks.every((c) => c.status === 'ok' || c.status === 'warn' || !c.expected.required)
    return { domain, checkedAt: new Date().toISOString(), ok, checks }
  }

  function newKey(domain: string, algorithm: Key['algorithm'], bits: number): Key {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const taken = new Set((keys.get(domain) ?? []).map((k) => k.selector))
    let selector = `s${day}`
    for (let i = 0; taken.has(selector); i++) selector = `s${day}${String.fromCharCode(98 + i)}`
    const p =
      algorithm === 'ed25519-sha256'
        ? generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64')
        : generateKeyPairSync('rsa', { modulusLength: bits }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    const k = algorithm === 'ed25519-sha256' ? 'ed25519' : 'rsa'
    const active = (keys.get(domain) ?? []).some((x) => x.state === 'active')
    return {
      selector,
      algorithm,
      ...(algorithm === 'rsa-sha256' ? { bits } : {}),
      state: active ? 'pending' : 'active',
      createdAt: new Date().toISOString(),
      record: {
        id: `dkim:${selector}`,
        type: 'TXT',
        name: `${selector}._domainkey.${domain}`,
        value: `v=DKIM1; k=${k}; p=${p}`,
        ttl: 3600,
        purpose: `DKIM public key (${selector})`,
        required: true,
      },
    }
  }

  async function caller(request: Request): Promise<{ operator: boolean; tenant: string | null } | Response> {
    const verified = await ctx.services.get(webAuthServiceRef).verifyRequest(request)
    if (!verified.ok) return verified.response
    const roles = verified.principal.roles ?? []
    return {
      operator: roles.includes('operator'),
      tenant: roles.includes('tenant-admin') ? verified.principal.tenant : null,
    }
  }

  const body = async (request: Request): Promise<Record<string, unknown>> => {
    const text = await request.text()
    return text ? (JSON.parse(text) as Record<string, unknown>) : {}
  }

  async function handle(request: Request): Promise<Response> {
    const who = await caller(request)
    if (who instanceof Response) return who
    const path = new URL(request.url).pathname.replace(/^\/api\/v1\/onboard/, '')
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
    const method = request.method
    if (!who.operator && (method !== 'GET' || who.tenant === null)) return problem(403, 'forbidden')
    if (parts[0] === 'certificates') {
      if (!who.operator) return problem(403, 'forbidden')
      if (parts.length === 1 && method === 'GET') return json({ certificates, orders: [...orders.values()] })
      if (parts.length === 1 && method === 'POST') {
        const names = (await body(request)).names
        if (!Array.isArray(names) || names.length === 0 || names.some((n) => typeof n !== 'string'))
          return problem(400, 'invalid-request', 'names must be a non-empty array of host names')
        const order: Order = { id: `o${orders.size + 1}`, names, status: 'pending', createdAt: new Date().toISOString() }
        orders.set(order.id, order)
        log.info(`fixture: ACME order ${order.id} for ${names.join(', ')}`)
        return json(order, 202)
      }
      if (parts[1] === 'orders' && parts[2] && method === 'GET') {
        const order = orders.get(parts[2])
        if (!order) return problem(404, 'not-found')
        if (order.status === 'pending') {
          if (order.names.some((n) => n.endsWith('.invalid'))) {
            order.status = 'invalid'
            order.error = 'HTTP-01 challenge failed: connection refused'
          } else {
            order.status = 'valid'
            certificates.push({
              names: order.names,
              notAfter: new Date(Date.now() + 90 * 86_400_000).toISOString(),
              issuer: 'Fixture ACME CA',
              source: 'acme',
            })
          }
        }
        return json(order)
      }
      return problem(404, 'not-found')
    }
    if (parts[0] !== 'domains' || !parts[1]) return problem(404, 'not-found')
    const domain = parts[1].toLowerCase()
    const info = await ctx.services.get(directoryServiceRef).domain(domain)
    if (!info || (!who.operator && info.tenant !== who.tenant)) return problem(404, 'not-found')
    const list = keys.get(domain) ?? []
    const route = `${method} ${parts.slice(2).join('/').replace(/^dkim\/[^/]+/, 'dkim/:s')}`
    switch (route) {
      case 'GET records':
        return json({ domain, records: records(domain) })
      case 'GET doctor':
        return json(await doctor(domain))
      case 'GET dkim':
        return json({ keys: list })
      case 'POST dkim': {
        const b = await body(request)
        const algorithm = b.algorithm === 'ed25519-sha256' ? 'ed25519-sha256' : 'rsa-sha256'
        const key = newKey(domain, algorithm, typeof b.bits === 'number' ? b.bits : 2048)
        keys.set(domain, [...list, key])
        log.info(`fixture: DKIM ${key.selector} for ${domain} (${key.state})`)
        return json(key, 201)
      }
      case 'POST dkim/:s/activate': {
        const key = list.find((k) => k.selector === parts[3])
        if (!key) return problem(404, 'not-found')
        const force = (await body(request)).force === true
        const published = (await found(key.record).catch(() => [])).some((v) => v.replace(/\s+/g, ' ') === key.record.value)
        if (!force && !published) return problem(409, 'dkim-not-published', `${key.record.name} does not resolve yet`)
        for (const k of list) if (k.state === 'active') k.state = 'retired'
        key.state = 'active'
        return json({ keys: list })
      }
      case 'DELETE dkim/:s': {
        const key = list.find((k) => k.selector === parts[3])
        if (!key) return problem(404, 'not-found')
        if (key.state === 'active') return problem(409, 'dkim-active', 'activate another key first')
        keys.set(
          domain,
          list.filter((k) => k !== key),
        )
        return new Response(null, { status: 204 })
      }
      default:
        return problem(404, 'not-found')
    }
  }

  return {
    name: 'onboard-fixture',
    http: [{ prefix: '/api/v1/onboard', auth: 'none', handle }],
    health: () => [{ name: 'onboard-fixture', ok: true }],
  }
}
