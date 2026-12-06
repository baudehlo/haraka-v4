import { randomUUID } from 'node:crypto'
import type { CertStore, Logger, TlsCredentials } from '@haraka/core'
import type { HttpMount } from 'haraka'
import { AcmeClient, type AcmeClientOptions } from './client.ts'
import { buildCsr, type CertKeyType, generateCertKey } from './csr.ts'
import { createHttp01Responder } from './responder.ts'
import {
  describeCertificate,
  loadAccountKey,
  loadCertificates,
  type StoredCertificate,
  saveCertificate,
} from './store.ts'

/** docs/s-admin/api.md */
export interface Certificate {
  names: string[]
  notAfter: string
  issuer: string
  source: 'acme' | 'file'
}

/** docs/s-admin/api.md */
export interface AcmeOrder {
  id: string
  names: string[]
  status: 'pending' | 'ready' | 'valid' | 'invalid'
  error?: string
  createdAt: string
}

export interface AcmeManagerOptions {
  readonly directoryUrl: string
  readonly dir: string
  readonly email?: string
  readonly fetch?: typeof fetch
  readonly now?: () => number
  readonly log: Logger
  /** Renew a certificate this many days before notAfter. */
  readonly renewBeforeDays?: number
  readonly keyType?: CertKeyType
  /** How often the renewal check runs after `start()`. */
  readonly renewIntervalMs?: number
  readonly pollIntervalMs?: AcmeClientOptions['pollIntervalMs']
  readonly maxRetryAfterMs?: AcmeClientOptions['maxRetryAfterMs']
  readonly pollTimeoutMs?: AcmeClientOptions['pollTimeoutMs']
}

export interface AcmeManager {
  readonly responder: HttpMount
  readonly certStore: CertStore
  /** Starts an order in the background; an order already running for the same names is returned instead. */
  order(names: readonly string[], signal?: AbortSignal): Promise<AcmeOrder>
  getOrder(id: string): AcmeOrder | null
  orders(): readonly AcmeOrder[]
  certificates(): Promise<readonly Certificate[]>
  /** Orders a renewal of every certificate within `renewBeforeDays` of expiry. */
  renewDue(signal?: AbortSignal): Promise<readonly AcmeOrder[]>
  /** Loads stored certificates, checks renewals, and repeats the check daily (unref'd timer). */
  start(): Promise<void>
  /** Aborts running orders and waits for them. */
  stop(): Promise<void>
}

const DAY_MS = 86_400_000
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/

/** Lower-cased, trailing dot dropped, duplicates removed; wildcards and non-LDH names are refused. */
export function normaliseNames(names: readonly string[]): string[] {
  const out: string[] = []
  for (const raw of names) {
    const name = raw.trim().toLowerCase().replace(/\.$/, '')
    if (name.length > 253 || !name.split('.').every((l) => LABEL.test(l)))
      throw new TypeError(`acme: not a DNS name: ${JSON.stringify(raw)}`)
    if (!out.includes(name)) out.push(name)
  }
  if (out.length === 0) throw new TypeError('acme: an order needs at least one name')
  return out
}

const sameNames = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((n) => b.includes(n))

export function createAcmeManager(o: AcmeManagerOptions): AcmeManager {
  const log = o.log.child({ scope: 'admin', origin: 'acme' })
  const now = o.now ?? Date.now
  const renewBeforeMs = (o.renewBeforeDays ?? 30) * DAY_MS
  const responder = createHttp01Responder()
  const orders = new Map<string, AcmeOrder>()
  const running = new Map<string, Promise<void>>()
  const certs = new Map<string, StoredCertificate>()
  let byName = new Map<string, StoredCertificate>()
  const watchers = new Set<(names: readonly string[]) => void>()
  const stopping = new AbortController()
  let timer: NodeJS.Timeout | undefined
  let client: Promise<AcmeClient> | undefined

  const getClient = (): Promise<AcmeClient> => {
    client ??= loadAccountKey(o.dir).then(({ key, created }) => {
      if (created) log.info(`created account key ${key.thumbprint}`)
      return new AcmeClient({ ...o, accountKey: key })
    })
    client.catch(() => {
      client = undefined
    })
    return client
  }

  const install = (cert: StoredCertificate): void => {
    certs.set(cert.id, cert)
    byName = new Map()
    for (const c of certs.values()) for (const n of c.names) byName.set(n, c)
  }

  async function run(record: AcmeOrder, signal: AbortSignal): Promise<void> {
    try {
      const acme = await getClient()
      await acme.account(o.email, signal)
      const key = generateCertKey(o.keyType)
      const issued = await acme.obtain({
        names: record.names,
        csr: buildCsr(record.names, key),
        responder,
        signal,
        onStatus: (status) => {
          if (status === 'ready') record.status = 'ready'
        },
      })
      const keyPem = key.export({ type: 'pkcs8', format: 'pem' }) as string
      const cert = describeCertificate(record.names[0] as string, keyPem, issued.chain, {
        id: record.id,
        names: record.names,
        createdAt: record.createdAt,
        issuedAt: new Date(now()).toISOString(),
        orderUrl: issued.orderUrl,
      })
      const missing = record.names.filter((n) => !cert.names.includes(n))
      if (missing.length) throw new Error(`issued certificate lacks ${missing.join(', ')}`)
      await saveCertificate(o.dir, cert)
      install(cert)
      record.status = 'valid'
      log.info(`order ${record.id} issued ${record.names.join(',')} notAfter=${new Date(cert.notAfter).toISOString()}`)
      notify(cert.names)
    } catch (err) {
      fail(record, err)
    }
  }

  const fail = (record: AcmeOrder, err: unknown): void => {
    record.status = 'invalid'
    record.error = err instanceof Error ? err.message : String(err)
    log.warn(`order ${record.id} for ${record.names.join(',')} failed: ${record.error}`)
  }

  /** A listener that throws must not undo an issued certificate or reach the process as an exception. */
  const notify = (names: readonly string[]): void => {
    for (const w of watchers) {
      try {
        w(names)
      } catch (err) {
        log.error(`certificate watcher failed for ${names.join(',')}: ${(err as Error).message}`)
      }
    }
  }

  const copy = (r: AcmeOrder): AcmeOrder => ({ ...r, names: [...r.names] })

  async function order(names: readonly string[], signal?: AbortSignal): Promise<AcmeOrder> {
    const wanted = normaliseNames(names)
    for (const id of running.keys()) {
      const r = orders.get(id) as AcmeOrder
      if (sameNames(r.names, wanted)) return copy(r)
    }
    const record: AcmeOrder = {
      id: randomUUID(),
      names: wanted,
      status: 'pending',
      createdAt: new Date(now()).toISOString(),
    }
    orders.set(record.id, record)
    log.info(`order ${record.id} started for ${wanted.join(',')}`)
    const both = signal ? AbortSignal.any([signal, stopping.signal]) : stopping.signal
    running.set(
      record.id,
      run(record, both)
        // run() records its own failures; this catch only keeps a bug there from becoming an unhandled rejection
        // node:coverage ignore next
        .catch((err) => fail(record, err))
        .finally(() => running.delete(record.id)),
    )
    return copy(record)
  }

  async function renewDue(signal?: AbortSignal): Promise<readonly AcmeOrder[]> {
    const due = [...certs.values()].filter((c) => c.notAfter - now() <= renewBeforeMs)
    const started: AcmeOrder[] = []
    for (const c of due) {
      log.info(`renewing ${c.names.join(',')}: notAfter=${new Date(c.notAfter).toISOString()}`)
      started.push(await order(c.names, signal))
    }
    return started
  }

  const certStore: CertStore = {
    name: 'acme',
    async lookup(servername): Promise<TlsCredentials | null> {
      if (servername === null) return null
      const cert = byName.get(servername.toLowerCase().replace(/\.$/, ''))
      if (cert === undefined) return null
      return { key: cert.keyPem, cert: cert.chainPem, names: cert.names, notAfter: cert.notAfter }
    },
    watch(onChange, signal) {
      if (signal?.aborted) return
      watchers.add(onChange)
      signal?.addEventListener('abort', () => watchers.delete(onChange), { once: true })
    },
    async list() {
      return [...certs.values()].map((c) => ({ names: [...c.names], notAfter: c.notAfter }))
    },
  }

  const checkRenewals = (): void => {
    renewDue().catch((err: unknown) => log.error(`renewal check failed: ${(err as Error).message}`))
  }

  return {
    responder,
    certStore,
    order,
    renewDue,
    getOrder: (id) => {
      const r = orders.get(id)
      return r === undefined ? null : copy(r)
    },
    orders: () => [...orders.values()].map(copy),
    async certificates() {
      return [...certs.values()].map((c) => ({
        names: [...c.names],
        notAfter: new Date(c.notAfter).toISOString(),
        issuer: c.issuer,
        source: 'acme' as const,
      }))
    },
    async start() {
      const loaded = await loadCertificates(o.dir, (id, err) =>
        log.warn(`skipping stored certificate ${id}: ${err.message}`),
      )
      for (const cert of loaded) {
        install(cert)
        if (cert.order && !orders.has(cert.order.id))
          orders.set(cert.order.id, {
            id: cert.order.id,
            names: [...cert.order.names],
            status: 'valid',
            createdAt: cert.order.createdAt,
          })
      }
      log.info(`loaded ${loaded.length} certificate(s) from ${o.dir}`)
      checkRenewals()
      timer = setInterval(checkRenewals, o.renewIntervalMs ?? DAY_MS)
      timer.unref()
    },
    async stop() {
      clearInterval(timer)
      stopping.abort(new Error('acme manager stopped'))
      await Promise.allSettled(running.values())
    },
  }
}
