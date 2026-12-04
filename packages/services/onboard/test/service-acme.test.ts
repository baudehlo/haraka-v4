import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { HarakaService, ServiceContext } from 'haraka'
import { zoneResolver } from '../../../../conformance/outbound/fake-dns.ts'
import { type AcmeManagerLike, type AcmeOrder, onboardService, tlsaValue } from '../src/index.ts'

// A daemon-style install root (config/ directory), DANE from tls.ini and an ACME manager, without s-auth.
const fixtures = new URL('../../../../conformance/outbound/fixtures/', import.meta.url)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-onboard-acme-'))
const conf = path.join(tmp, 'config')
const mxPem = fs.readFileSync(new URL('mx.pem', fixtures), 'utf8')
const selfPem = fs.readFileSync(new URL('self.pem', fixtures), 'utf8')
const orders: AcmeOrder[] = []

interface Reply {
  readonly records: { id: string; value: string }[]
  readonly names: string[]
  readonly id: string
  readonly status: string
  readonly certificates: { issuer: string }[]
  readonly orders: unknown[]
}
let started = 0
let stopped = 0
let acmeDir = ''

const acme: AcmeManagerLike = {
  responder: {
    prefix: '/.well-known/acme-challenge',
    auth: 'none',
    handle: async () => new Response('token.thumb'),
  },
  certStore: {
    name: 'acme',
    lookup: async (name) =>
      name === 'mx2.example.test' ? { key: '', cert: selfPem, names: [name], notAfter: 0 } : null,
  },
  // as the real manager: an order runs in the background and an aborted signal fails it
  order: async (names, signal) => {
    const o: AcmeOrder = {
      id: `o${orders.length + 1}`,
      names: [...names],
      status: 'pending',
      createdAt: new Date(0).toISOString(),
    }
    signal?.addEventListener(
      'abort',
      () => {
        o.status = 'invalid'
      },
      { once: true },
    )
    orders.push(o)
    return o
  },
  getOrder: (id) => orders.find((o) => o.id === id) ?? null,
  orders: () => orders,
  certificates: async () => [
    { names: ['mx2.example.test'], notAfter: '2027-01-01T00:00:00.000Z', issuer: 'Test CA', source: 'acme' },
  ],
  start: async () => void started++,
  stop: async () => void stopped++,
}

let service: HarakaService
const noServices = {
  get: () => {
    throw new Error('unused')
  },
  find: () => undefined,
}

before(async () => {
  fs.mkdirSync(conf, { recursive: true })
  fs.writeFileSync(path.join(conf, 'me'), 'mx1.example.test\n')
  fs.writeFileSync(path.join(conf, 'services'), '')
  fs.writeFileSync(path.join(conf, 'tls_cert.pem'), mxPem)
  fs.writeFileSync(path.join(conf, 'http.ini'), '[main]\nhost=127.0.0.1\nport=0\n')
  fs.writeFileSync(
    path.join(conf, 'onboard.ini'),
    '[main]\nmx=mx1.example.test,mx2.example.test,mx3.example.test\n[dane]\nenabled=true\n[acme]\nenabled=true\n',
  )
})
after(async () => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('DANE records from tls.ini and ACME certificates; ACME routes; responder mounted; lifecycle', async () => {
  const { createConfigLoader } = await import('@haraka/config')
  const { createLogger } = await import('@haraka/core')
  const log = createLogger({ sinks: [] }, { scope: 'boot' })
  const config = createConfigLoader({ kind: 'directory', dir: conf, watch: false }, log)
  const ctx = {
    config,
    me: 'mx1.example.test',
    root: tmp,
    log,
    services: noServices,
    kernel: undefined,
    signal: new AbortController().signal,
  } as unknown as ServiceContext
  service = await onboardService({
    dns: zoneResolver({}),
    acme: (cfg) => {
      acmeDir = cfg.dir
      return acme
    },
  })(ctx)
  assert.equal(acmeDir, path.join(conf, 'acme'))
  assert.deepEqual(
    service.http?.map((m) => m.prefix),
    ['/api/v1/onboard', '/.well-known/acme-challenge'],
  )
  assert.deepEqual(service.certStores, [acme.certStore])
  await service.start?.()
  // no certificate for the server's own name yet: starting orders one
  assert.deepEqual(
    orders.map((o) => o.names),
    [['mx1.example.test']],
  )
  orders.length = 0
  await service.drain?.(1000)
  assert.equal(started, 1)
  assert.equal(stopped, 1)
  assert.deepEqual(service.health?.(), [{ name: 'onboard', ok: true }])
  const mount = service.http?.[0]
  const res = (await mount?.handle(
    new Request('http://x/api/v1/onboard/domains/example.test/records'),
    undefined,
  )) as Response
  assert.equal(res.status, 503)
  assert.equal(((await res.json()) as { type: string }).type, 'no-web-auth')
})

test('records and ACME behind an operator session', async () => {
  const { createConfigLoader } = await import('@haraka/config')
  const { createLogger } = await import('@haraka/core')
  const log = createLogger({ sinks: [] }, { scope: 'boot' })
  const config = createConfigLoader({ kind: 'directory', dir: conf, watch: false }, log)
  const operator = {
    ok: true as const,
    identity: {} as never,
    principal: { id: 'p1', name: 'root@example.test', roles: ['operator'], tenant: null } as never,
    via: 'bearer' as const,
    session: null,
    token: null,
  }
  const svc = await onboardService({ dns: zoneResolver({}), acme: () => acme })({
    config,
    me: 'mx1.example.test',
    root: tmp,
    log,
    services: {
      get: () => {
        throw new Error('unused')
      },
      find: (ref: { id: string }) => (ref.id === 'auth.web' ? { verifyRequest: async () => operator } : undefined),
    },
    kernel: undefined,
    signal: new AbortController().signal,
  } as unknown as ServiceContext)
  const call = async (method: string, p: string, body?: unknown) => {
    // the server aborts a request's signal once its response is sent
    const sent = new AbortController()
    const r = (await svc.http?.[0]?.handle(
      new Request(`http://x/api/v1/onboard${p}`, {
        method,
        ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
      }),
      sent.signal,
    )) as Response
    const reply = { status: r.status, body: (await r.json()) as Reply }
    sent.abort()
    return reply
  }
  const records = (await call('GET', '/domains/example.test/records')).body.records as { id: string; value: string }[]
  const tlsa = Object.fromEntries(records.filter((r) => r.id.startsWith('tlsa:')).map((r) => [r.id, r.value]))
  assert.deepEqual(tlsa, {
    'tlsa:mx1.example.test': tlsaValue(mxPem),
    'tlsa:mx2.example.test': tlsaValue(selfPem),
    'tlsa:mx3.example.test': tlsaValue(mxPem),
  })
  const order = await call('POST', '/certificates', { names: ['MX1.example.test', 'mta-sts.example.test'] })
  assert.equal(order.status, 202)
  assert.deepEqual(order.body.names, ['mx1.example.test', 'mta-sts.example.test'])
  assert.equal((await call('GET', `/certificates/orders/${order.body.id}`)).body.status, 'pending')
  assert.equal((await call('GET', '/certificates/orders/zzz')).status, 404)
  const list = await call('GET', '/certificates')
  assert.equal(list.body.certificates[0]?.issuer, 'Test CA')
  assert.equal(list.body.orders.length, 1)
  fs.rmSync(path.join(conf, 'tls_cert.pem'))
  const without = (await call('GET', '/domains/example.test/records')).body.records as { id: string }[]
  assert.deepEqual(
    without.filter((r) => r.id.startsWith('tlsa:')).map((r) => r.id),
    ['tlsa:mx2.example.test'],
  )
})
