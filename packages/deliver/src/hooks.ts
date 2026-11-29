import type { ContextSpec, ContextView, HookTable, LogContext, TenantId } from '@haraka/core'
import { resolveScope } from '@haraka/core'
import type { DeliverHooks, LocalDelivery } from './index.ts'

/** The ids every delivery line carries: the queue item, and the SMTP transaction it came from (00 §3.2.14.4). */
export function deliveryLogContext(item: LocalDelivery['item']): LogContext {
  return {
    queue_id: item.id,
    trace_id: item.traceId,
    ...(item.origin.txn !== null && { txn_id: item.origin.txn }),
    ...(item.tenant !== null && { tenant: item.tenant as TenantId }),
  }
}

/** Scope chain of one recipient: listener `deliver`, then tenant, recipient domain and account (07 §4.1). */
class DeliveryView implements ContextView {
  readonly session = null
  readonly txn = null
  readonly server = null
  readonly results = null
  readonly relaying = false
  readonly delivery: LocalDelivery
  constructor(delivery: LocalDelivery) {
    this.delivery = delivery
  }
  get key(): object {
    return this.delivery.item
  }
  get scope() {
    const { item, rcpt } = this.delivery
    return resolveScope({
      listener: 'deliver',
      tenant: item.tenant,
      recipientDomain: rcpt.address.host,
      account: rcpt.account,
    })
  }
  get logContext(): LogContext {
    const account = this.delivery.rcpt.account
    return { ...deliveryLogContext(this.delivery.item), ...(account !== null && { account }) }
  }
}

export const localDeliveryContext: ContextSpec<LocalDelivery> = { view: (delivery) => new DeliveryView(delivery) }

/** The runtime half of `DeliverHooks`; `haraka` spreads it into the composed table. */
export const deliverHookTable: HookTable<DeliverHooks> = {
  deliver_resolve: { kind: 'provide', context: localDeliveryContext, decisions: ['reject', 'tempfail'] },
  deliver_sieve: { kind: 'transform', context: localDeliveryContext, decisions: [] },
  deliver_classify: {
    kind: 'decide',
    context: localDeliveryContext,
    decisions: ['accept', 'quarantine', 'reject', 'tempfail', 'discard'],
  },
  deliver_encrypt: { kind: 'transform', context: localDeliveryContext, decisions: [] },
  delivered_local: { kind: 'observe', context: localDeliveryContext },
}
