import { directoryServiceRef } from '@haraka/auth'
import { schema } from '@haraka/config'
import type { QueueId, TraceId } from '@haraka/core'
import { createDeliverService, createLmtpHandler, type ForwardRequest, startLocalDelivery } from '@haraka/deliver'
import { type QueueStore, queueStoreRef } from '@haraka/queue'
import { storeServiceRef } from '@haraka/store'
import type { HarakaService, ServiceContext, TcpMount } from './service.ts'

const deliverSchema = schema({
  main: {
    /** Local deliveries in flight at once per process. */
    concurrency: 'int=4',
  },
})

/** A redirect or forward becomes a new queue item to the targets' domains (class `remote`), same sender and notes. */
function forwarder(queue: QueueStore) {
  return async (req: ForwardRequest, signal?: AbortSignal): Promise<readonly QueueId[]> => {
    const { Address } = await import('@haraka/email-address')
    const items = await queue.enqueue(
      {
        traceId: req.item.traceId as TraceId,
        tenant: req.item.tenant,
        mailFrom: req.item.mailFrom,
        mailParams: req.item.mailParams,
        rcpts: req.to.map((to) => {
          const address = new Address(`<${to}>`) as never as ForwardRequest['item']['mailFrom']
          const domain = String(address.host).toLowerCase()
          return { address, params: {}, destination: { class: 'remote', domain, transport: 'smtp', relay: null } }
        }),
        notes: req.item.notes,
        origin: req.item.origin,
        dsn: req.item.dsn,
        body: req.body(),
      },
      signal,
    )
    return items.map((i) => i.id)
  }
}

/**
 * The built-in `deliver` service (07 §4.2): the local delivery step behind the `local` queue class, and LMTP-in for
 * an external MTA when deliver.ini has a `[listener:lmtp]` section. The directory and the store come from the services
 * listed before it in config/services; the queue store from `queueStoreRef`.
 */
export async function deliverService(ctx: ServiceContext): Promise<HarakaService> {
  const cfg = (await ctx.config.load('deliver.ini', deliverSchema)).current().value.main
  const raw = ((await ctx.config.raw('deliver.ini', 'ini')) ?? {}) as Record<string, unknown>
  const queue = ctx.services.find(queueStoreRef)
  const deliver = createDeliverService({
    directory: ctx.services.get(directoryServiceRef),
    store: ctx.services.get(storeServiceRef),
    log: ctx.log,
    kernel: ctx.kernel as never,
    ...(queue === undefined ? {} : { forward: forwarder(queue) }),
  })
  let worker: ReturnType<typeof startLocalDelivery> | null = null
  const tcp: TcpMount[] =
    raw['listener:lmtp'] === undefined
      ? []
      : [{ listener: 'lmtp', handler: createLmtpHandler({ deliver, me: ctx.me }) }]
  return {
    name: 'deliver',
    tcp,
    async start() {
      if (queue !== undefined)
        worker = startLocalDelivery({ queue, deliver, log: ctx.log, concurrency: cfg.concurrency })
    },
    async drain(deadlineMs) {
      await worker?.drain(deadlineMs)
    },
    health: () => [
      { name: 'deliver', ok: true, detail: worker === null ? 'no queue store' : `${worker.active} active` },
    ],
  }
}
