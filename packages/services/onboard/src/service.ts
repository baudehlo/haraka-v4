import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { webAuthServiceRef, directoryServiceRef, problem } from '@haraka/auth'
import { loadClientSettings, mtaStsPolicy } from '@haraka/autoconfig'
import { schema } from '@haraka/config'
import { type DnsResolver, dnsServiceRef } from '@haraka/core'
import { dkimSignConfigShape } from '@haraka/outbound'
import type { HarakaService, HttpMount, ServiceContext, ServiceFactory } from 'haraka'
import { createAcmeManager } from './acme/index.ts'
import type { AcmeManagerLike } from './certificates.ts'
import { type OnboardConfig, onboardConfigShape } from './config.ts'
import { DkimKeyDirectory, type DkimKeyFile } from './dkim.ts'
import { type PolicyFetcher, type RedirectFetcher, runDoctor } from './doctor.ts'
import { domainRecords, mxHosts } from './records.ts'
import { listenForChallenges, type ResponderListener } from './responder-listener.ts'
import { type Onboarding, onboardMount } from './routes.ts'

export interface OnboardServiceOptions {
  /** Default: the server's `dnsServiceRef`. */
  readonly dns?: DnsResolver
  readonly fetchPolicy?: PolicyFetcher
  readonly fetchRedirect?: RedirectFetcher
  /** Builds the ACME manager when `[acme] enabled`; default `createAcmeManager` from the `[acme]` settings. */
  readonly acme?: (cfg: OnboardConfig['acme'] & { dir: string }, ctx: ServiceContext) => AcmeManagerLike
  readonly now?: () => number
}

/** The directory the server reads config from: `<root>/config`, or the root itself (s-server S20); library mode: `./config`. */
export function configDirOf(root: string | null): string {
  if (root === null) return path.resolve('config')
  const sub = path.join(root, 'config')
  return existsSync(sub) ? sub : root
}

async function readPem(file: string): Promise<string | null> {
  return readFile(file, 'utf8').catch(() => null)
}

const defaultAcme: NonNullable<OnboardServiceOptions['acme']> = (cfg, ctx) =>
  createAcmeManager({
    directoryUrl: cfg.directory_url,
    dir: cfg.dir,
    log: ctx.log,
    renewBeforeDays: cfg.renew_before_days,
    ...(cfg.email ? { email: cfg.email } : {}),
  })

/** DNS records, the doctor, DKIM keys and ACME behind `/api/v1/onboard`, as a service for `config/services`. */
export function onboardService(opts: OnboardServiceOptions = {}): ServiceFactory {
  return async (ctx: ServiceContext): Promise<HarakaService> => {
    const configDir = configDirOf(ctx.root)
    const handle = await ctx.config.load('onboard.ini', schema(onboardConfigShape))
    const cfg = () => handle.current().value as OnboardConfig
    const client = await loadClientSettings(ctx)
    const signCfg = (await ctx.config.load('dkim_sign.ini', schema(dkimSignConfigShape))).current().value
    const keys = new DkimKeyDirectory(path.resolve(configDir, cfg().dkim.dir || signCfg.main.keys_dir), opts.now)
    const dns = () => opts.dns ?? ctx.services.get(dnsServiceRef)
    const log = ctx.log.child({ scope: 'admin', origin: 'onboard' })
    const acmeCfg = cfg().acme
    const acme = acmeCfg.enabled
      ? (opts.acme ?? defaultAcme)({ ...acmeCfg, dir: path.resolve(configDir, acmeCfg.dir || 'acme') }, ctx)
      : undefined
    let challenges: ResponderListener | undefined

    /** The certificate each MX host presents: ACME's when it has one, else tls.ini's. */
    const certificates = async (hosts: readonly string[]): Promise<Map<string, string>> => {
      const tls = ((await ctx.config.raw('tls.ini', 'ini').catch(() => null)) as { main?: { cert?: string } } | null)
        ?.main
      const filePem = await readPem(path.resolve(configDir, tls?.cert ?? 'tls_cert.pem'))
      const out = new Map<string, string>()
      for (const host of hosts) {
        const issued = await acme?.certStore.lookup(host)
        const pem = issued ? Buffer.from(issued.cert).toString() : filePem
        if (pem) out.set(host, pem)
      }
      return out
    }

    const records = async (domain: string, dkim?: readonly DkimKeyFile[]) => {
      const c = cfg()
      return domainRecords({
        domain,
        me: ctx.me,
        config: c,
        client: client(),
        dkim: dkim ?? (await keys.list(domain)),
        ...(c.dane.enabled ? { certificates: await certificates(mxHosts({ config: c, me: ctx.me })) } : {}),
      })
    }
    const doctorOptions = () => ({
      dns: dns(),
      timeoutMs: cfg().doctor.timeout,
      ...(opts.fetchPolicy ? { fetchPolicy: opts.fetchPolicy } : {}),
      ...(opts.fetchRedirect ? { fetchRedirect: opts.fetchRedirect } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    })

    const onboarding: Onboarding = {
      records: (domain) => records(domain),
      doctor: async (domain, signal) => {
        const c = cfg()
        return runDoctor(
          {
            domain,
            records: await records(domain),
            mxHosts: mxHosts({ config: c, me: ctx.me }),
            addresses: [...c.main.ipv4, ...c.main.ipv6],
            mtaStsPolicy: mtaStsPolicy(client().mtaSts),
            davUrl: client().dav?.url ?? null,
          },
          doctorOptions(),
          signal,
        )
      },
      keys: (domain) => keys.list(domain),
      generateKey: (domain, algorithm, bits) =>
        keys.generate(domain, algorithm ?? cfg().dkim.algorithm, bits ?? cfg().dkim.bits),
      activateKey: (domain, selector) => keys.activate(domain, selector),
      removeKey: (domain, selector) => keys.remove(domain, selector),
      published: async (domain, key, signal) => {
        const record = (await records(domain, [{ ...key, state: 'active' }])).find(
          (r) => r.id === `dkim:${key.selector}`,
        )
        const report = await runDoctor(
          { domain, records: record ? [record] : [], mxHosts: [], addresses: [], mtaStsPolicy: null },
          doctorOptions(),
          signal,
        )
        return report.checks[0]?.status === 'ok'
      },
    }

    const mount = onboardMount({
      onboarding,
      verify: async (request, signal, client) => {
        const web = ctx.services.find(webAuthServiceRef)
        if (!web)
          return { ok: false, response: problem(503, 'no-web-auth', 'list @haraka/auth before @haraka/onboard') }
        return web.verifyRequest(request, client, signal)
      },
      log,
      ...(acme ? { acme } : {}),
      ...(ctx.services.find(directoryServiceRef) ? { directory: ctx.services.get(directoryServiceRef) } : {}),
    })
    const http: HttpMount[] = [mount, ...(acme ? [acme.responder] : [])]
    return {
      name: 'onboard',
      http,
      ...(acme ? { certStores: [acme.certStore] } : {}),
      start: async () => {
        if (!acme) return
        await acme.start()
        if (acmeCfg.listen) {
          challenges = await listenForChallenges(acmeCfg.listen, acme.responder)
          log.info(`acme: HTTP-01 responder on ${acmeCfg.listen} (port ${challenges.port})`)
        }
        // quickstart's promise: enabling ACME gets the server's own name a certificate, no operator order needed
        if ((await acme.certStore.lookup(ctx.me)) === null) {
          const order = await acme.order([ctx.me])
          log.info(`acme: ordered a certificate for ${ctx.me} (${order.id})`)
        }
      },
      drain: async () => {
        await challenges?.close()
        await acme?.stop()
      },
      health: () => [{ name: 'onboard', ok: true }],
    }
  }
}

export const service: ServiceFactory = onboardService()
