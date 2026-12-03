import { directoryServiceRef } from '@haraka/auth'
import { schema } from '@haraka/config'
import {
  createDeliverService,
  createLmtpHandler,
  directDeliverRef,
  recipientCheckRef,
  sharedFolders,
  startLocalDelivery,
} from '@haraka/deliver'
import { imapSieveRef } from '@haraka/imap/imapsieve'
import { DEFAULT_NAMESPACES } from '@haraka/imap/namespace'
import { dsnReporterRef } from '@haraka/outbound'
import { sieveDeliverySeams } from '@haraka/sieve'
import { queueStoreRef } from '@haraka/queue'
import { sharingServiceRef, storeServiceRef } from '@haraka/store'
import type { HarakaService, ServiceContext, TcpMount } from './service.ts'

const deliverSchema = schema({
  main: {
    /**
     * Local deliveries in flight at once per process. Each waits on device flushes (blob, store commit, queue); more in
     * flight make bigger group commits. Memory: up to this many whole messages.
     */
    concurrency: 'int=32',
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
 * The built-in `deliver` service (07 §4.2): the local delivery step behind the `local` queue class, and LMTP-in for
 * an external MTA when deliver.ini has a `[listener:lmtp]` section. The directory and the store come from the services
 * listed before it in config/services; the queue store from `queueStoreRef`. Bounces and SUCCESS notices go through
 * the outbound service's DSN reporter (RFC 5321 §6.1), so outbound must be composed too.
 */
export async function deliverService(ctx: ServiceContext): Promise<HarakaService> {
  const live = await ctx.config.load('deliver.ini', deliverSchema)
  const all = live.current().value
  const cfg = all.main
  const raw = ((await ctx.config.raw('deliver.ini', 'ini')) ?? {}) as Record<string, unknown>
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
  const seams = sieveDeliverySeams({
    services: ctx.services,
    me: ctx.me,
    log: ctx.log,
    ...(all.srs.secret ? { srs: { secret: all.srs.secret } } : {}),
    runner: { shared },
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
    unverified: () => {
      const policy = live.current().value.vacation.unverified
      return policy === 'inherit' ? (ctx.services.find(dsnReporterRef)?.unverified ?? 'drop') : policy
    },
  })
  let worker: ReturnType<typeof startLocalDelivery> | null = null
  const tcp: TcpMount[] =
    raw['listener:lmtp'] === undefined
      ? []
      : [{ listener: 'lmtp', handler: createLmtpHandler({ deliver, me: ctx.me }) }]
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
