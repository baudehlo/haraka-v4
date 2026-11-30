import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { calendarParts, eventSpan, organizerOf } from '../src/cal/invite.ts'
import { describeRule } from '../src/cal/recurrence.ts'
import { localMs, toDate } from '../src/cal/time.ts'
import type { CalendarEvent } from '../src/cal/types.ts'
import type { Email } from '../src/jmap/types.ts'
import { formatRoute } from '../src/routes.ts'
import { errorText } from '../src/state/mail.ts'
import { useApp } from './hooks.ts'
import { Icon } from './icons.tsx'

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o })
const dateFmt = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const timeFmt = fmt({ hour: 'numeric', minute: '2-digit' })

/**
 * An invitation (a text/calendar part, RFC 6047) as an event summary with "Add to calendar": the server parses it
 * (CalendarEvent/parse, draft-35 §5.13) and the event is created, or updated when its uid is already there.
 * Accept and Decline wait for scheduling (D6).
 */
export function InviteCards({ email }: { email: Email }): JSX.Element | null {
  const { calendar } = useApp()
  const parts = calendar.available ? calendarParts(email) : []
  if (parts.length === 0) return null
  return (
    <>
      {parts.map((p) => (
        <InviteCard key={p.blobId} blobId={p.blobId as string} />
      ))}
    </>
  )
}

function InviteCard({ blobId }: { blobId: string }): JSX.Element | null {
  const { calendar, model, navigate } = useApp()
  const [events, setEvents] = useState<CalendarEvent[] | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    calendar
      .parse(blobId)
      .then(async (list) => {
        const uid = list[0]?.uid
        const existing = uid === undefined ? null : await calendar.findUid(uid)
        if (!live) return
        setEvents(list)
        setSaved(existing)
      })
      .catch(() => live && setEvents([]))
    return () => {
      live = false
    }
  }, [calendar, blobId])
  if (events === null || events.length === 0) return null
  // the main event of a series comes first; overrides of single occurrences travel with it
  const e = events.find((x) => !x.recurrenceId) ?? (events[0] as CalendarEvent)
  const span = eventSpan(e, calendar.zone)
  const cancelled = e.method === 'cancel' || e.status === 'cancelled'
  const location = Object.values(e.locations ?? {})[0]?.name
  const organizer = organizerOf(e)
  const add = async (): Promise<void> => {
    setBusy(true)
    try {
      const id = await calendar.addParsed(e)
      setSaved(id)
      model.notify(saved === null ? 'Added to your calendar' : 'Updated in your calendar')
    } catch (err) {
      model.notify(errorText(err), true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class={`invite${cancelled ? ' cancelled' : ''}`} aria-label="Invitation">
      <div class="invite-date" aria-hidden="true">
        <span>{fmt({ month: 'short' }).format(span.start)}</span>
        <strong class="invite-day">{new Date(span.start).getUTCDate()}</strong>
      </div>
      <div class="invite-body">
        <h3>
          {cancelled ? 'Cancelled: ' : ''}
          {e.title || '(No title)'}
        </h3>
        <div>
          {dateFmt.format(span.start)}
          {span.allDay ? ', all day' : `, ${timeFmt.format(span.start)} – ${timeFmt.format(span.end)}`}
        </div>
        {e.recurrenceRule ? <div class="muted">{describeRule(e.recurrenceRule, localMs(e.start))}</div> : null}
        {location ? <div class="muted">{location}</div> : null}
        {organizer ? <div class="muted">Organiser: {organizer}</div> : null}
        <div class="form-foot">
          {cancelled ? null : (
            <button type="button" class="primary" disabled={busy} onClick={() => add()}>
              <Icon name="calendar" /> {saved === null ? 'Add to calendar' : 'Update in calendar'}
            </button>
          )}
          {saved !== null ? (
            <button
              type="button"
              class="link"
              onClick={() => navigate(formatRoute({ kind: 'calendar', view: 'week', date: toDate(span.start) }))}
            >
              Show in calendar
            </button>
          ) : null}
        </div>
      </div>
    </section>
  )
}
