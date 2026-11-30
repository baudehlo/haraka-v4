import { type QueueId, reject, reply } from '@haraka/core'
import { type QueueStore, queueStoreRef } from '@haraka/queue'
import { definePlugin } from './define.ts'

/** v3.4.1: STATUS answers only a client on this host with no proxy hop in between (`every_hop_local`). */
const everyHopLocal = (s: { remote: { isLocal: boolean }; proxy: unknown }) => s.remote.isLocal && s.proxy === null

type Result = { ok: unknown } | { error: string }

/**
 * The v3 STATUS commands over the v4 queue store. POOL LIST answers `{}`: outbound pools are not exposed this way
 * (their gauges are on /api/v1/metrics). QUEUE PUSH retries the item's destination, the finest retry the store has.
 */
export async function statusCommand(queue: QueueStore | undefined, line: string): Promise<Result> {
  const [noun = '', verb = '', arg = ''] = line.trim().split(/\s+/)
  const cmd = `${noun} ${verb}`.toUpperCase()
  if (cmd === 'POOL LIST') return { ok: {} }
  if (noun.toUpperCase() !== 'QUEUE') return { error: 'unknown STATUS command' }
  if (queue === undefined) return { error: 'no queue store' }
  switch (cmd) {
    case 'QUEUE LIST':
    case 'QUEUE INSPECT': {
      const { items } = await queue.list({}, { limit: 1000 })
      return {
        ok: items.map((i) => ({
          file: i.id,
          uuid: i.origin.txn,
          queue_time: i.queuedAt,
          domain: i.destination.domain,
          from: String(i.mailFrom),
          to: i.rcpts.map((r) => String(r.address)),
        })),
      }
    }
    case 'QUEUE STATS': {
      const s = await queue.stats()
      return { ok: { items: s.items, bytes: s.bytes, oldest: s.oldest, byClass: Object.fromEntries(s.byClass) } }
    }
    case 'QUEUE DISCARD':
      return (await queue.remove(arg as QueueId)) ? { ok: 'OK' } : { error: 'invalid queue file' }
    case 'QUEUE PUSH': {
      const item = await queue.get(arg as QueueId)
      if (item === null) return { error: 'invalid queue file' }
      await queue.retryNow({ class: item.destination.class, domain: item.destination.domain })
      return { ok: 'OK' }
    }
    default:
      return { error: 'unknown QUEUE command' }
  }
}

/** v3 `status`: the STATUS verb, for local clients only, over the v4 queue (the admin API has the same operations). */
export const statusPlugin = definePlugin({
  name: 'status',
  hooks: {
    capabilities(ctx, caps) {
      return everyHopLocal(ctx.session) ? [...caps, 'STATUS'] : caps
    },
    async unrecognized_command(ctx, verb, rest) {
      if (verb.toUpperCase() !== 'STATUS') return
      if (!everyHopLocal(ctx.session)) return reject(550, '5.7.1', 'STATUS not allowed remotely')
      const r = await statusCommand(ctx.services.find(queueStoreRef), rest)
      if ('error' in r) return reject(550, '5.7.1', r.error)
      return reply(211, undefined, JSON.stringify(r.ok))
    },
  },
})
