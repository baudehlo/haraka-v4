import type { CalendarAlert, CollectionId } from '@haraka/groupware'
import type { JmapAccount } from '../account.ts'
import { isObject } from '../args.ts'
import { eventsOf } from './event.ts'
import type { Groupware } from './gw.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

interface Due {
  readonly at: number
  readonly alert: CalendarAlert
}

/**
 * draft-35 §6.4 CalendarAlert push: fires each alert of the account's subscribed calendars when its trigger time
 * passes, from the index's alarm triggers (d0-dav D12). Drafts (§5 `isDraft`) and acknowledged alerts (§6.2) are
 * skipped. Each watch re-arms on the account's groupware beacons and at least hourly.
 */
export class CalendarAlerts {
  readonly #gw: Groupware
  readonly #now: () => number

  constructor(gw: Groupware, now: () => number) {
    this.#gw = gw
    this.#now = now
  }

  async #due(account: JmapAccount, start: number, end: number): Promise<Due[]> {
    const store = await this.#gw.store(account)
    const subscribed = (await store.collections('calendar'))
      .filter((c) => c.isSubscribed && c.role !== 'inbox')
      .map((c) => c.id as CollectionId)
    if (!subscribed.length) return []
    const out: Due[] = []
    for await (const page of store.query(
      { kind: 'calendar', collections: subscribed, alarms: { start, end } },
      { parsed: true },
    ))
      for (const o of page) {
        if (o.parsed?.kind !== 'calendar') continue
        const events = eventsOf(o)
        for (const a of o.parsed.index.alarms) {
          if (a.at < start || a.at >= end) continue
          const e = events.find((x) => x.event.recurrenceId === a.recurrenceId) ?? events[0]
          if (!e || e.event.isDraft === true) continue
          const alert = isObject(e.event.alerts) ? e.event.alerts[a.alertId] : undefined
          if (isObject(alert) && typeof alert.acknowledged === 'string' && Date.parse(alert.acknowledged) >= a.at)
            continue
          out.push({
            at: a.at,
            alert: {
              '@type': 'CalendarAlert',
              accountId: account.id,
              calendarEventId: e.id,
              uid: String(e.event.uid),
              recurrenceId: a.recurrenceId,
              alertId: a.alertId,
            },
          })
        }
      }
    return out.toSorted((x, y) => x.at - y.at)
  }

  /** Calls `emit` for each alert that triggers from now on; returns the stop function. */
  watch(account: JmapAccount, emit: (alert: CalendarAlert) => void, onError: (err: Error) => void): () => void {
    let from = this.#now()
    let timer: NodeJS.Timeout | undefined
    let stopped = false
    let running: Promise<void> = Promise.resolve()
    const tick = async () => {
      if (stopped) return
      clearTimeout(timer)
      const now = this.#now()
      for (const d of await this.#due(account, from, now + 1)) if (!stopped) emit(d.alert)
      from = now + 1
      const next = (await this.#due(account, from, from + DAY))[0]
      if (!stopped) timer = setTimeout(arm, Math.max(0, Math.min((next?.at ?? from + HOUR) - this.#now(), HOUR)))
    }
    const arm = () => {
      running = running.then(tick).catch(onError)
    }
    const unwatch = this.#gw.watch(account, arm)
    arm()
    return () => {
      stopped = true
      clearTimeout(timer)
      unwatch()
    }
  }
}
