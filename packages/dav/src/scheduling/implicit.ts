import type { Cancellable } from '@haraka/core'
import {
  type GroupwareOrigin,
  type GroupwareParser,
  icalendarCodec,
  type ImipRecipientResult,
  type JCal,
} from '@haraka/groupware'
import type { DavPrincipal } from '../resource.ts'
import { calAddress, organizerOf, type SchedulingPlan } from './itip.ts'
import type { Scheduler } from './scheduler.ts'

/** A user's calendar user addresses (RFC 6638 §2.4.1): their e-mail addresses as `mailto:`. */
export const myAddresses = (principal: DavPrincipal): string[] => principal.emails.map((e) => calAddress(`mailto:${e}`))

/** The RFC 5322 From of a user's iTIP messages: the address they take part with, else their first. */
function fromOf(principal: DavPrincipal, plan: SchedulingPlan, ical: JCal | null): string {
  const mine = myAddresses(principal)
  const organizer = ical && organizerOf(ical)?.address
  const used =
    plan.role === 'organizer'
      ? organizer
      : plan.messages[0]?.ical[2]
          .flatMap((c) => c[1])
          .find((p) => p[0] === 'attendee' && mine.includes(calAddress(p[3])))?.[3]
  const address = calAddress(used ?? mine[0] ?? '')
  return address.startsWith('mailto:') ? address.slice(7) : (principal.emails[0] ?? principal.name)
}

/**
 * Sends a plan's messages through the scheduler as `principal` (RFC 6638 §3.2) and returns each recipient's
 * SCHEDULE-STATUS. A message the parser refuses is reported 5.1 for its recipients; sending never fails the write.
 */
export async function sendPlan(
  plan: SchedulingPlan,
  ctx: {
    readonly scheduler: Scheduler
    readonly parser: GroupwareParser
    readonly principal: DavPrincipal
    readonly origin: GroupwareOrigin
    readonly window: { start: number; end: number }
    readonly signal?: Cancellable
  },
  object: JCal | null,
): Promise<Map<string, string>> {
  const statuses = new Map<string, string>()
  const from = fromOf(ctx.principal, plan, object)
  for (const m of plan.messages) {
    let results: readonly ImipRecipientResult[]
    try {
      const parsed = ctx.parser.parseItip(icalendarCodec.serialize(m.ical), { window: ctx.window })
      results = await ctx.scheduler.send(
        {
          account: ctx.principal.account,
          principal: ctx.principal.id,
          from,
          to: m.recipients,
          message: ctx.scheduler.message(parsed, `mailto:${from}`),
          origin: ctx.origin,
        },
        ctx.signal,
      )
    } catch (err) {
      if (ctx.signal?.aborted) throw err
      results = m.recipients.map((r) => ({ calendarAddress: r, status: '5.1' as const }))
    }
    for (const r of results) statuses.set(r.calendarAddress, r.status)
  }
  return statuses
}
