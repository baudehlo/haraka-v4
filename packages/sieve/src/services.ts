import { directoryServiceRef } from '@haraka/auth'
import type { Address, Logger, PrincipalId, Services } from '@haraka/core'
import type { DeliverServiceOptions, SieveRunner } from '@haraka/deliver'
import { type Destination, queueStoreRef } from '@haraka/queue'
import { storeServiceRef } from '@haraka/store'
import { createQueueForward, createQueueSender } from './forward.ts'
import { createSieveRunner, type SieveRunnerOptions } from './runner.ts'
import type { SrsOptions } from './srs.ts'
import { metadataScriptStore, sieveScriptStoreRef } from './storage.ts'

export interface SieveDeliverySeams {
  readonly sieve: SieveRunner
  readonly forward: NonNullable<DeliverServiceOptions['forward']>
}

/**
 * The delivery step's `sieve` and `forward` seams from the server's services: the script store (`sieveScriptStoreRef`,
 * else account metadata), the outbound queue (`queueStoreRef`, read on each send) and the directory (the account's
 * own addresses, and which sender domains are local and need no SRS).
 */
export function sieveDeliverySeams(opts: {
  readonly services: Services
  readonly me: string
  readonly log: Logger
  /** SRS for redirects and forwards; without it the original sender is kept. */
  readonly srs?: Omit<SrsOptions, 'domain'> & { readonly domain?: string }
  readonly runner?: Partial<SieveRunnerOptions>
}): SieveDeliverySeams {
  const { services } = opts
  const store = services.get(storeServiceRef)
  const directory = services.find(directoryServiceRef)
  const queue = () => services.find(queueStoreRef)
  const scripts = services.find(sieveScriptStoreRef) ?? metadataScriptStore(store)
  const isLocal = async (domain: string) => {
    const d = await directory?.domain(domain.toLowerCase())
    return d !== undefined && d !== null && d.kind !== 'relay'
  }
  // our own domains go to the delivery step, as the SMTP queue default routes them
  const route = async (rcpt: Address): Promise<Destination> => {
    const domain = (rcpt.host ?? '').toLowerCase()
    return (await isLocal(domain))
      ? { class: 'local', domain, transport: 'store', relay: null }
      : { class: 'remote', domain, transport: 'smtp', relay: null }
  }
  const sieve = createSieveRunner({
    scripts,
    store,
    me: opts.me,
    send: createQueueSender({ queue, route }),
    addresses: async (account, signal) =>
      (await directory?.principal(account as string as PrincipalId, signal))?.emails ?? [],
    ...opts.runner,
  })
  const forward = createQueueForward({
    queue,
    route,
    ...(opts.srs && { srs: { domain: opts.me, ...opts.srs, local: isLocal } }),
  })
  return { sieve, forward }
}
