import os from 'node:os'
import path from 'node:path'
import { directoryServiceRef } from '@haraka/auth'
import { dnsServiceRef } from '@haraka/core'
import { schema } from '@haraka/config/schema'
import { createDeliverService, createLmtpHandler, sharedFolders, startLocalDelivery } from '@haraka/deliver'
import { directDeliverRef, recipientCheckRef } from '@haraka/queue'
import { imapSieveRef } from '@haraka/imap/imapsieve'
import { DEFAULT_NAMESPACES } from '@haraka/imap/namespace'
import { dkimKeyStoreRef, dkimSignConfigShape, dsnReporterRef, fileKeyStore } from '@haraka/outbound'
import { type ForwardSeal, sieveDeliverySeams } from '@haraka/sieve'
import { queueStoreRef } from '@haraka/queue'
import { sharingServiceRef, storeServiceRef } from '@haraka/store'
import { configDirOf, type HarakaService, type ServiceContext, type TcpMount } from 'haraka'
import { connectionSchema } from 'haraka/extension'

const deliverSchema = schema({
  main: {
    /**
     * Local deliveries in flight at once per process. Each waits on device flushes (blob, store commit, queue); more in
     * flight make bigger group commits. Memory: up to this many messages of `max_in_memory` bytes.
     */
    concurrency: 'int=32',
    /**
     * Messages up to this size are held in memory and stored through `appendRaw` (one RPC); larger ones are re-read
     * from the queue file or spool for each pass (index, Sieve, the blob write) and streamed to the store, so memory
     * stays bounded whatever the message size. LMTP-in keeps the same amount in memory and spools the rest.
     */
    max_in_memory: 'bytes=1MB',
    /**
     * Deliver local-only non-relaying SMTP mail directly to the mail store at end of DATA instead of writing a queue
     * file first. Falls back to the queue on deferral or transient store errors so no message is lost.
     */
    direct_local: 'bool=false',
    /**
     * Addresses and principals one recipient may expand to through aliases, lists and groups; more refuses it with
     * 550 5.4.6. Each address counts once, so a shared sub-list costs nothing extra.
     */
    max_expansion: 'int=10000',
  },
  srs: {
    /** HMAC secret for SRS on redirects and forwards; empty = keep the original sender. */
    secret: 'secret?',
  },
  vacation: {
    /**
     * Vacation replies to unverified senders: `inherit` follows `outbound.ini [dsn] unverified` (default `drop`),
     * `drop` suppresses them, `send` allows them independently of DSN policy.
     */
    unverified: 'enum:inherit|drop|send=inherit',
  },
})

/**
 * The sealer of what delivery forwards, from `arc.ini [seal]` (RFC 8617): `d=` is `domain`, signed with that domain's
 * first DKIM key (a `dkimKeyStoreRef` service, else dkim_sign.ini `keys_dir`), recording SPF for the arrival IP and
 * the envelope sender, DKIM, DMARC and the ARC chain. @haraka/mailauth is imported only by an install with a `[seal]`
 * section, as `lazyPlugins` imports the checks only when config/plugins names them.
 */
async function arcForwardSeal(ctx: ServiceContext): Promise<ForwardSeal | undefined> {
  const raw = (await ctx.config.raw('arc.ini', 'ini').catch(() => null)) as { seal?: unknown } | null
  if (!raw?.seal || typeof raw.seal !== 'object') return undefined
  const { arcSealConfig, createArcSealer } = await import('@haraka/mailauth')
  const boot = ctx.log.child({ scope: 'boot', origin: 'arc' })
  const seal = (await ctx.config.load('arc.ini', arcSealConfig)).current().value.seal
  if (!seal.enabled) return undefined
  if (!seal.domain) {
    boot.warn('ARC sealing is off: arc.ini [seal] has no domain')
    return undefined
  }
  const { keys_dir } = (await ctx.config.load('dkim_sign.ini', schema(dkimSignConfigShape))).current().value.main
  const keys = ctx.services.find(dkimKeyStoreRef) ?? fileKeyStore(path.resolve(configDirOf(ctx.root), keys_dir))
  boot.info(`ARC sealing of forwarded mail as ${seal.domain}`)
  return createArcSealer({
    domain: seal.domain,
    keys: (domain, signal) => keys.keys(domain, signal),
    dns: ctx.services.get(dnsServiceRef),
    me: seal.authserv_id ?? ctx.me,
    timeoutMs: seal.timeout,
    log: ctx.log,
  })
}

/**
 * The built-in `deliver` service (07 §4.2): the local delivery step behind the `local` queue class, and LMTP-in for
 * an external MTA when deliver.ini has a `[listener:lmtp]` section. The directory and the store come from the services
 * listed before it in config/services; the queue store from `queueStoreRef`. Bounces and SUCCESS notices go through
 * the outbound service's DSN reporter (RFC 5321 §6.1), so outbound must be composed too. What delivery forwards
 * (aliases, list members, Sieve redirects) is sealed with ARC when `arc.ini [seal]` names a domain (`arcForwardSeal`).
 */
export async function deliverService(ctx: ServiceContext): Promise<HarakaService> {
  const live = await ctx.config.load('deliver.ini', deliverSchema)
  const all = live.current().value
  const cfg = all.main
  const raw = ((await ctx.config.raw('deliver.ini', 'ini')) ?? {}) as Record<string, unknown>
  // the encrypted spool SMTP uses (connection.ini `spool_dir`): deliver copies to it, LMTP-in spills to it
  const spoolSetting = (await ctx.config.load('connection.ini', connectionSchema)).current().value.main.spool_dir
  const spoolDir = path.resolve(ctx.root ?? process.cwd(), spoolSetting ?? os.tmpdir())
  const queue = ctx.services.find(queueStoreRef)
  const directory = ctx.services.get(directoryServiceRef)
  // SH36: Sieve names other accounts' mailboxes with the IMAP namespace prefixes
  const ns = (((await ctx.config.raw('imap.ini', 'ini')) ?? {}) as { namespace?: Record<string, unknown> }).namespace
  const shared = sharedFolders({
    sharing: ctx.services.get(sharingServiceRef),
    directory,
    namespaces: {
      other: String(ns?.other ?? '') || DEFAULT_NAMESPACES.other,
      shared: String(ns?.shared ?? '') || DEFAULT_NAMESPACES.shared,
    },
  })
  const seal = await arcForwardSeal(ctx)
  const seams = sieveDeliverySeams({
    services: ctx.services,
    me: ctx.me,
    log: ctx.log,
    ...(all.srs.secret ? { srs: { secret: all.srs.secret } } : {}),
    ...(seal && { seal }),
    // Sieve reads a message whole up to the size deliver holds in memory, and streams a larger one
    runner: { shared, maxInMemory: cfg.max_in_memory },
  })
  const deliver = createDeliverService({
    directory,
    store: ctx.services.get(storeServiceRef),
    log: ctx.log,
    kernel: ctx.kernel as never,
    sieve: seams.sieve,
    forward: seams.forward,
    shared,
    maxExpansion: cfg.max_expansion,
    maxInMemory: cfg.max_in_memory,
    // a body deliver cannot re-read is copied to the encrypted spool
    spoolDir,
    unverified: () => {
      const policy = live.current().value.vacation.unverified
      return policy === 'inherit' ? (ctx.services.find(dsnReporterRef)?.unverified ?? 'drop') : policy
    },
  })
  let worker: ReturnType<typeof startLocalDelivery> | null = null
  const tcp: TcpMount[] =
    raw['listener:lmtp'] === undefined
      ? []
      : [
          {
            listener: 'lmtp',
            handler: createLmtpHandler({ deliver, me: ctx.me, maxInMemory: cfg.max_in_memory, spoolDir }),
          },
        ]
  return {
    name: 'deliver',
    tcp,
    // the SMTP session refuses at RCPT and end of DATA what delivery would refuse (docs/x-backscatter D2)
    provides: [
      { ref: recipientCheckRef, impl: deliver },
      {
        ref: directDeliverRef,
        impl: {
          deliver,
          enabled: () => live.current().value.main.direct_local,
        },
      },
      { ref: imapSieveRef, impl: seams.imapsieve },
    ],
    async start() {
      if (queue === undefined) return
      const dsn = ctx.services.find(dsnReporterRef)
      if (dsn === undefined) ctx.log.warn('no outbound service: local delivery failures send no DSN')
      worker = startLocalDelivery({
        queue,
        deliver,
        log: ctx.log,
        concurrency: cfg.concurrency,
        ...(dsn && { report: (item, rcpts) => dsn.final(item, rcpts) }),
      })
    },
    async drain(deadlineMs) {
      await worker?.drain(deadlineMs)
      await deliver.close?.()
      await seams.sieve.close?.()
    },
    health: () => [
      { name: 'deliver', ok: true, detail: worker === null ? 'no queue store' : `${worker.active} active` },
    ],
  }
}
