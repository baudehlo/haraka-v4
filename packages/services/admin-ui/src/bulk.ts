import type { GroupBy, QueueGroup, QueueTarget } from './server-api.ts'

export type BulkAction = 'suspend' | 'resume' | 'retry' | 'rebind' | 'bounce'

export const GROUP_LABEL: Readonly<Record<GroupBy, string>> = {
  site: 'MX site',
  domain: 'Domain',
  tenant: 'Tenant',
  campaign: 'Campaign',
  pool: 'Egress pool',
}

/** The group kind inside a sentence. */
const NOUN: Readonly<Record<GroupBy, string>> = {
  site: 'MX site',
  domain: 'domain',
  tenant: 'tenant',
  campaign: 'campaign',
  pool: 'egress pool',
}

/** A group's name in the table; the null group has none. */
export const groupName = (by: GroupBy, key: string | null): string =>
  key ?? (by === 'site' ? '(not looked up yet)' : `(no ${NOUN[by]})`)

export const groupTotal = (g: QueueGroup): number => g.ready + g.deferred + g.leased + g.quarantined

/** The items an action changes now: retry takes deferred ones; rebind and bounce leave leased and quarantined. */
export function affected(action: BulkAction, g: QueueGroup): number {
  if (action === 'retry') return g.deferred
  if (action === 'rebind' || action === 'bounce') return g.ready + g.deferred
  return groupTotal(g)
}

/** The actions a group row offers: none for the null group; a tenant cannot be suspended as a whole. */
export function actionsFor(by: GroupBy, key: string | null): BulkAction[] {
  if (key === null) return []
  const all: BulkAction[] = ['suspend', 'resume', 'retry', 'rebind', 'bounce']
  return by === 'tenant' ? all.filter((a) => a !== 'suspend' && a !== 'resume') : all
}

/** The filter form's fields (strings) → the selectors; blank ones are left out. */
export function targetFromForm(form: Readonly<Record<string, string>>): QueueTarget {
  const out: Record<string, string> = {}
  for (const k of ['domain', 'tenant', 'campaign', 'pool'] as const) {
    const v = form[k]?.trim()
    if (v) out[k] = k === 'domain' ? v.toLowerCase() : v
  }
  return out
}

/** A row's selectors: the filter, narrowed to the row's group. */
export const rowTarget = (by: GroupBy, key: string, filter: QueueTarget): QueueTarget => ({ ...filter, [by]: key })

const VERB: Readonly<Record<BulkAction, string>> = {
  suspend: 'Suspend',
  resume: 'Resume',
  retry: 'Retry now',
  rebind: 'Move',
  bounce: 'Bounce',
}

/** The confirmation question: `Bounce 1,234 items of campaign promo?` */
export function confirmText(action: BulkAction, by: GroupBy, key: string, n: number, to?: string | null): string {
  const what = `${n.toLocaleString('en')} item${n === 1 ? '' : 's'} of ${NOUN[by]} ${key}`
  if (action === 'rebind') return `Move ${what} to ${to ? `pool ${to}` : 'the default pool selection'}?`
  if (action === 'suspend' || action === 'resume')
    return `${VERB[action]} ${NOUN[by]} ${key} (${n.toLocaleString('en')} queued)?`
  return `${VERB[action]} ${what}?`
}

export const actionLabel = (a: BulkAction): string => VERB[a]
