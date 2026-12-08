import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { schema } from '@haraka/config/schema'
import {
  clockServiceRef,
  dnsServiceRef,
  HarakaError,
  type HookKernel,
  kvServiceRef,
  metricsServiceRef,
} from '@haraka/core'
import { type OutboundHooks, type OutboundTransport, queueStoreRef } from '@haraka/queue'
import { directoryServiceRef } from '@haraka/sasl'
import type { HarakaService, ServiceContext, ServiceFactory } from 'haraka'
import { outboundConfigSchema, type ServiceSettings, toSettings, v3TlsIniSchema } from './config.ts'
import type { Dialer } from './dial.ts'
import { stubResolver } from './dns/client.ts'
import { type DkimKeyStore, dkimKeyStoreRef, dkimSignConfigShape, fileKeyStore } from './dkim/plugin.ts'
import { type DkimKey, signMessage } from './dkim/sign.ts'
import { dsnReporter, dsnReporterRef, type GeneratedMessage, type PrepareGenerated } from './dsn-queue.ts'
import { httpsStsFetch, kvStsCache, memoryStsCache, type StsFetch, StsResolver } from './mta-sts.ts'
import { ConnectionPool } from './pool.ts'
import { OutboundRunner } from './runner.ts'
import { TlsReportCollector, tlsReportsServiceRef } from './tls-rpt.ts'
import { sendTlsReports, untilUtcMidnight } from './tls-rpt-send.ts'
import { SmtpTransport } from './transport.ts'

/**
 * The keys of `host`, else of its nearest parent domain that has keys: a quickstart install's key is for the mail
 * domain, while MAILER-DAEMON@<host> sends the reports, and a parent's signature is aligned under DMARC's relaxed
 * mode (RFC 7489 §3.1.1).
 */
async function domainKeys(store: DkimKeyStore, host: string): Promise<readonly DkimKey[]> {
  for (let d = host; d.includes('.'); d = d.slice(d.indexOf('.') + 1)) {
    const found = await store.keys(d)
    if (found.length) return found
  }
  return []
}

export interface OutboundServiceOptions {
  /** Transports besides the built-in `smtp` and `lmtp` (an ESP API, the local store). */
  readonly transports?: readonly OutboundTransport[]
  readonly dialer?: Dialer
  readonly stsFetch?: StsFetch
  /** Extra trusted CAs for SMTP and MTA-STS certificates, next to `tls.ca`. */
  readonly ca?: readonly (string | Uint8Array)[]
  /** For `main.me` when unset; the server's name (config/me) by default. */
  readonly hostname?: string
  /** The config dir dkim_sign.ini `keys_dir` is relative to (as `dkimSignPlugin`'s); default `./config`. */
  readonly configDir?: string
  /** Runs before a DSN or TLS report is signed and queued: haraka runs `pre_send_trans_email` here, as v3 did. */
  readonly beforeQueue?: PrepareGenerated
}

/** A PEM file in config/, as v3 read tls.ini's `key` and `cert`. */
async function configPem(ctx: ServiceContext, file: string): Promise<Uint8Array> {
  const pem = await ctx.config.raw(file, 'binary')
  if (!(pem instanceof Uint8Array)) throw new HarakaError('CONFIG_INVALID', `outbound client certificate: no ${file}`)
  return pem
}

/**
 * The outbound delivery service (docs/decisions N3): it reads `outbound.ini`, takes the queue store, DNS and
 * optionally KV and clock services by ref, and provides the TLS-RPT collector (`tlsReportsServiceRef`) and the DSN
 * reporter for the delivery step's final outcomes (`dsnReporterRef`). Pool and
 * timeout settings apply at start; `enabled`, scheduling, retry, DSN and TLS settings follow config reloads.
 */
export function outboundService(opts: OutboundServiceOptions = {}): ServiceFactory {
  return async (ctx): Promise<HarakaService> => {
    const log = ctx.log.child({ origin: 'outbound' })
    const handle = await ctx.config.load('outbound.ini', outboundConfigSchema)
    const tlsIni = await ctx.config.load('tls.ini', v3TlsIniSchema)
    const read = () => toSettings(handle.current().value, opts.hostname ?? ctx.me, tlsIni.current().value)
    let settings: ServiceSettings = read()
    // from start to drain, delivery follows `enabled` across reloads; null outside that window
    let delivering: boolean | null = null
    const applyEnabled = (live = delivering !== null) => {
      if (!live || delivering === settings.enabled) return
      delivering = settings.enabled
      if (delivering) runner.start()
      else runner.stop()
      log.info(`outbound delivery ${delivering ? 'enabled' : 'disabled'} (outbound.ini main.enabled=${delivering})`)
    }
    const reload = (file: string) => () => {
      try {
        settings = read()
      } catch (err) {
        log.error(`${file} reload ignored: ${(err as Error).message}`)
      }
      applyEnabled()
    }
    handle.subscribe(reload('outbound.ini'))
    tlsIni.subscribe(reload('tls.ini'))
    const store = ctx.services.get(queueStoreRef)
    const dns = ctx.services.get(dnsServiceRef)
    const kv = ctx.services.find(kvServiceRef)
    const clock = ctx.services.find(clockServiceRef)
    const caFile = settings.caFile ? [await readFile(settings.caFile, 'utf8')] : []
    const clientCert = settings.clientCert && {
      key: await configPem(ctx, settings.clientCert.key),
      cert: await configPem(ctx, settings.clientCert.cert),
    }
    const ca = opts.ca || caFile.length ? [...(opts.ca ?? []), ...caFile] : undefined
    const pool = new ConnectionPool({
      maxMessages: settings.pool.maxMessages,
      idleMs: settings.pool.idleMs,
      maxIdlePerKey: settings.maxPerDestination,
    })
    const dane = settings.daneResolver ? stubResolver(settings.daneResolver) : undefined
    const transport = (name: string, mode: 'smtp' | 'lmtp') =>
      new SmtpTransport({
        name,
        mode,
        helo: settings.me,
        dns,
        pool,
        ...(opts.dialer && { dialer: opts.dialer }),
        preference: settings.preference,
        localMxOk: settings.localMxOk,
        mxAddressLimit: settings.mxAddressLimit,
        timeouts: settings.timeouts,
        ...(ca && { ca }),
        ...(clientCert && { clientCert }),
        ...(clock && { now: () => clock.now() }),
        ...(dane && { dane }),
        tlsHosts: () => settings.tlsHosts,
        implicitTls: (host) =>
          settings.relay?.implicitTls === true &&
          host.exchange === settings.relay.host &&
          host.port === settings.relay.port,
      })
    const transports = new Map<string, OutboundTransport>([
      ['smtp', transport('smtp', 'smtp')],
      ['lmtp', transport('lmtp', 'lmtp')],
    ])
    for (const t of opts.transports ?? []) transports.set(t.name, t)
    const reports = new TlsReportCollector(clock?.now())
    const sts = new StsResolver({
      dns,
      fetch: opts.stsFetch ?? httpsStsFetch({ dns, ...(ca && { ca }) }),
      cache: kv ? kvStsCache(kv) : memoryStsCache(),
      ...(clock && { clock }),
    })
    // as dkim_sign and the ARC sealer: the key store service (@haraka/onboard/dkim), else dkim_sign.ini keys_dir; a
    // domain without keys there is signed only by a v3 signer in `beforeQueue` (haraka-plugin-dkim, N48)
    const keys =
      ctx.services.find(dkimKeyStoreRef) ??
      fileKeyStore(
        path.resolve(
          opts.configDir ?? 'config',
          (await ctx.config.load('dkim_sign.ini', schema(dkimSignConfigShape))).current().value.main.keys_dir,
        ),
      )
    const prepare = async (mail: GeneratedMessage): Promise<GeneratedMessage> => {
      const ready = opts.beforeQueue ? await opts.beforeQueue(mail) : mail
      const sigs = signMessage(ready.message, await domainKeys(keys, settings.me))
      const signed = Buffer.from(sigs.map((s) => `DKIM-Signature:${s}\r\n`).join(''))
      return { ...ready, message: Buffer.concat([signed, ready.message]) }
    }
    const localDomain = async (domain: string) => {
      const info = await ctx.services.find(directoryServiceRef)?.domain(domain)
      return ['local', 'alias'].includes(String(info?.kind))
    }
    const runner = new OutboundRunner({
      store,
      // HarakaHooks extends OutboundHooks: the composed kernel serves every outbound hook
      kernel: ctx.kernel as unknown as HookKernel<OutboundHooks>,
      transports,
      dns,
      sts,
      tlsReports: reports,
      settings: () => settings,
      log,
      ...(clock && { clock }),
      prepare,
      ...(ctx.services.find(metricsServiceRef) && { metrics: ctx.services.find(metricsServiceRef) }),
      localDomain,
    })
    let reportTimer: NodeJS.Timeout | undefined
    const sendReports = async () => {
      const results = await sendTlsReports(reports, {
        dns,
        store,
        org: { name: settings.tlsRpt.org, contact: settings.tlsRpt.contact },
        from: settings.tlsRpt.from,
        me: settings.me,
        prepare,
      })
      for (const r of results) log[r.ok ? 'info' : 'warn'](`TLS-RPT for ${r.domain} to ${r.uri}: ${r.detail}`)
    }
    const scheduleReports = () => {
      reportTimer = setTimeout(
        () => {
          if (settings.tlsRpt.enabled)
            void sendReports().catch((err: Error) => log.error('TLS-RPT sending failed', err))
          scheduleReports()
        },
        untilUtcMidnight((clock ?? Date).now()),
      )
      reportTimer.unref()
    }
    return {
      name: 'outbound',
      provides: [
        { ref: tlsReportsServiceRef, impl: reports },
        {
          ref: dsnReporterRef,
          impl: dsnReporter({
            store,
            settings: () => settings,
            log,
            localDomain,
            prepare,
            ...(clock && { now: () => clock.now() }),
          }),
        },
      ],
      async start() {
        scheduleReports()
        applyEnabled(true)
      },
      async drain(deadlineMs) {
        clearTimeout(reportTimer)
        delivering = null
        await runner.drain(deadlineMs)
        await pool.close()
      },
      health: () => [
        {
          name: 'outbound',
          ok: true,
          detail: `${runner.active} active, ${pool.idle} idle connections, ${runner.counts.attempts} attempts`,
        },
      ],
    }
  }
}
