import type { JSX } from 'preact'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { type EventForm, formOf, newForm } from '../src/cal/event-form.ts'
import {
  agendaDays,
  type CalendarView,
  inAllDayRow,
  layoutDay,
  layoutRow,
  type Occurrence,
  overlaps,
  snap,
  stepAnchor,
  viewRange,
  viewTitle,
} from '../src/cal/layout.ts'
import { DAY_MS, localMs, toDate, wallOf } from '../src/cal/time.ts'
import type { CalendarEvent } from '../src/cal/types.ts'
import type { Command } from '../src/keys.ts'
import { formatRoute, parseRoute } from '../src/routes.ts'
import type { Scope } from '../src/state/calendar.ts'
import { errorText } from '../src/state/mail.ts'
import { statusWords } from '../src/cal/rsvp.ts'
import { EventDialog, ScopeDialog } from './event-dialog.tsx'
import { type AppContext, useApp, useStore } from './hooks.ts'
import { Icon } from './icons.tsx'
import { contextMenu } from './menu.tsx'
import { Store } from '../src/state/store.ts'

/** Pixels per hour in the day and week grids. */
const HOUR_PX = 48
const PX_PER_MIN = HOUR_PX / 60
const VIEW_LABELS: Readonly<Record<CalendarView, string>> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  agenda: 'Agenda',
}

/** Display local ms are formatted as if UTC: they already are wall-clock times of the display zone. */
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o })
const timeFmt = fmt({ hour: 'numeric', minute: '2-digit' })
const dayNameFmt = fmt({ weekday: 'short' })
const dayFullFmt = fmt({ weekday: 'long', day: 'numeric', month: 'long' })
const hourFmt = fmt({ hour: 'numeric' })

interface NewEvent {
  readonly participants?: string
  readonly calendarId?: string
}

/** The next new event, asked for outside the calendar screen: "Invite to an event", a calendar's "New event". */
const asked = new Store<{ next: NewEvent | null }>({ next: null })

/** The top bar's calendar search; the calendar screen shows the matching events while it is not empty. */
export const calendarQuery = new Store<{ q: string }>({ q: '' })

const nextHour = (zone: string): number => Math.ceil(wallOf(Date.now(), zone) / 3_600_000) * 3_600_000

export function newEventFor(ctx: AppContext, next: NewEvent): void {
  asked.set({ next })
  if (parseRoute(location.hash).kind !== 'calendar')
    ctx.navigate(formatRoute({ kind: 'calendar', view: 'week', date: '' }))
}

export const colourOf = (c: { color?: string | null } | undefined): string => c?.color || 'var(--accent)'

interface Editing {
  readonly form: EventForm
  readonly occ: Occurrence | null
  readonly event: CalendarEvent | null
}

/** A change to an occurrence of a series waits for "this / following / all". */
interface PendingDrop {
  readonly occ: Occurrence
  readonly verb: 'move' | 'delete'
  readonly apply: (scope: Scope) => Promise<void>
}

export function CalendarScreen({ view, date }: { view: CalendarView; date: string }): JSX.Element {
  const { calendar, model, navigate, screenKeys } = useApp()
  const status = useStore(calendar.store, (s) => s.status)
  const calendars = useStore(calendar.store, (s) => s.calendars)
  const occurrences = useStore(calendar.store, (s) => s.occurrences)
  const anchor = date ? localMs(date) : calendar.today()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [drop, setDrop] = useState<PendingDrop | null>(null)

  useEffect(() => {
    calendar.start().catch((err) => model.notify(errorText(err), true))
  }, [calendar, model])
  useEffect(() => {
    if (status !== 'ready') return
    calendar.setView(view, anchor).catch((err) => model.notify(errorText(err), true))
  }, [calendar, model, status, view, anchor])

  const go = useCallback(
    (v: CalendarView, day: number) => navigate(formatRoute({ kind: 'calendar', view: v, date: toDate(day) })),
    [navigate],
  )
  const shown = useMemo(() => {
    const visible = new Set(calendars.filter((c) => c.isVisible).map((c) => c.id))
    return occurrences.filter((o) => visible.has(o.calendarId))
  }, [calendars, occurrences])
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars])
  // a shared calendar: only what the owner allows (jmap-calendars §4 mayWriteAll)
  const writable = useMemo(() => calendars.filter((c) => c.myRights?.mayWriteAll !== false), [calendars])
  const mayWrite = (calendarId: string): boolean => byId.get(calendarId)?.myRights?.mayWriteAll !== false

  const create = useCallback(
    (start: number, allDay = false, calendarId?: string, participants = '') => {
      const cal = writable.find((c) => c.id === calendarId) ?? writable.find((c) => c.isDefault) ?? writable[0]
      if (cal === undefined) return
      setEditing({
        form: { ...newForm(start, { calendarId: cal.id, zone: calendar.zone, allDay }), participants },
        occ: null,
        event: null,
      })
    },
    [calendar, writable],
  )
  const next = useStore(asked, (s) => s.next)
  useEffect(() => {
    if (next === null || status !== 'ready' || writable.length === 0) return
    asked.set({ next: null })
    create(nextHour(calendar.zone), false, next.calendarId, next.participants)
  }, [next, status, writable, create, calendar])
  const open = useCallback(
    async (occ: Occurrence) => {
      try {
        await calendar.identities()
        const event = await calendar.event(occ.id)
        const base = occ.recurring ? await calendar.event(occ.baseId) : event
        // the occurrence's own times, the series' rule
        const form = formOf({ ...event, recurrenceRule: base.recurrenceRule }, calendar.zone)
        setEditing({ form, occ, event: { ...event, recurrenceRule: base.recurrenceRule } })
      } catch (err) {
        model.notify(errorText(err), true)
      }
    },
    [calendar, model],
  )
  const report = (p: Promise<void>): void => {
    p.catch((err) => {
      model.notify(errorText(err), true)
      calendar.load().catch(() => {})
    })
  }
  /** A drop on an occurrence of a series asks which occurrences move. */
  const dropped = (occ: Occurrence, apply: (scope: Scope) => Promise<void>): void => {
    if (!mayWrite(occ.calendarId)) {
      model.notify('You can view this calendar but not change it', true)
      calendar.load().catch(() => {})
    } else if (occ.recurring) setDrop({ occ, verb: 'move', apply })
    else report(apply('all'))
  }
  const duplicate = async (occ: Occurrence): Promise<void> => {
    const event = await calendar.event(occ.id)
    const base = occ.recurring ? await calendar.event(occ.baseId) : event
    const form = formOf({ ...event, recurrenceRule: base.recurrenceRule }, calendar.zone)
    const cal = writable.find((c) => c.id === form.calendarId) ?? writable.find((c) => c.isDefault) ?? writable[0]
    if (cal !== undefined) setEditing({ form: { ...form, calendarId: cal.id }, occ: null, event: null })
  }
  const remove = (occ: Occurrence): void => {
    const apply = (scope: Scope): Promise<void> => calendar.remove(occ, scope)
    if (occ.recurring) setDrop({ occ, verb: 'delete', apply })
    else if (window.confirm(`Delete "${occ.event.title || '(No title)'}"?`)) report(apply('all'))
  }
  const eventMenu = (occ: Occurrence) =>
    contextMenu(occ.event.title || '(No title)', () => [
      { label: mayWrite(occ.calendarId) ? 'Edit' : 'Open', icon: 'drafts', hint: 'Enter', run: () => open(occ) },
      writable.length > 0 && {
        label: 'Duplicate',
        icon: 'plus',
        run: () => duplicate(occ).catch((err) => model.notify(errorText(err), true)),
      },
      mayWrite(occ.calendarId) && '-',
      mayWrite(occ.calendarId) && { label: 'Delete…', icon: 'trash', danger: true, run: () => remove(occ) },
    ])

  // a layout effect: the keys must follow the view at once, before the next key press
  useLayoutEffect(() => {
    screenKeys.current = (command: Command): boolean => {
      // the address is ahead of the render when keys come quickly
      const r = parseRoute(location.hash)
      const v = r.kind === 'calendar' ? r.view : view
      const at = r.kind === 'calendar' && r.date ? localMs(r.date) : calendar.today()
      const run: Partial<Record<Command, () => void>> = {
        today: () => go(v, calendar.today()),
        nextPeriod: () => go(v, stepAnchor(v, at, 1)),
        prevPeriod: () => go(v, stepAnchor(v, at, -1)),
        dayView: () => go('day', at),
        weekView: () => go('week', at),
        monthView: () => go('month', at),
        agendaView: () => go('agenda', at),
        newEvent: () => create(at + 9 * 3_600_000),
      }
      const f = run[command]
      if (f === undefined || editing !== null || drop !== null) return false
      f()
      return true
    }
    return () => {
      screenKeys.current = null
    }
  }, [screenKeys, go, view, calendar, create, editing, drop])

  const q = useStore(calendarQuery, (s) => s.q)
  const [found, setFound] = useState<readonly Occurrence[] | null>(null)
  useEffect(() => {
    if (q === '' || status !== 'ready') return setFound(null)
    let alive = true
    calendar.search(q).then(
      (list) => alive && setFound(list),
      (err) => model.notify(errorText(err), true),
    )
    return () => {
      alive = false
    }
  }, [q, status, calendar, model, occurrences])

  const { start, end } = viewRange(view, anchor, calendar.firstDay)
  const days = Array.from({ length: Math.round((end - start) / DAY_MS) }, (_, i) => start + i * DAY_MS)

  return (
    <section class="calendar" aria-label="Calendar" data-status={status}>
      <div class="cal-toolbar">
        <button type="button" onClick={() => go(view, calendar.today())} title="Today (t)">
          Today
        </button>
        <button
          type="button"
          class="icon-btn"
          title="Previous (p)"
          onClick={() => go(view, stepAnchor(view, anchor, -1))}
        >
          <Icon name="back" label="Previous" />
        </button>
        <button
          type="button"
          class="icon-btn flip"
          title="Next (n)"
          onClick={() => go(view, stepAnchor(view, anchor, 1))}
        >
          <Icon name="back" label="Next" />
        </button>
        <h2 class="cal-title" aria-live="polite">
          {viewTitle(view, anchor, calendar.firstDay)}
        </h2>
        <fieldset class="segmented" aria-label="View">
          {(Object.keys(VIEW_LABELS) as CalendarView[]).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={v === view}
              class={v === view ? 'current' : ''}
              onClick={() => go(v, anchor)}
            >
              {VIEW_LABELS[v]}
            </button>
          ))}
        </fieldset>
        {writable.length > 0 ? (
          <button type="button" class="primary" onClick={() => create(anchor + 9 * 3_600_000)} title="New event (c)">
            <Icon name="plus" /> New event
          </button>
        ) : null}
      </div>
      {q !== '' ? (
        <SearchResults
          q={q}
          found={found}
          colour={(o) => colourOf(byId.get(o.calendarId))}
          onOpen={open}
          onMenu={eventMenu}
        />
      ) : null}
      {q === '' && (view === 'day' || view === 'week') ? (
        <TimeGrid
          days={days}
          occs={shown}
          today={calendar.today()}
          colour={(o) => colourOf(byId.get(o.calendarId))}
          onOpen={open}
          onMenu={eventMenu}
          onCreate={create}
          onDayClick={(d) => go('day', d)}
          onMove={(occ, s) => dropped(occ, (scope) => calendar.move(occ, s, scope))}
          onResize={(occ, e) => dropped(occ, (scope) => calendar.resize(occ, e, scope))}
        />
      ) : null}
      {q === '' && view === 'month' ? (
        <MonthGrid
          days={days}
          month={new Date(anchor).getUTCMonth()}
          occs={shown}
          today={calendar.today()}
          colour={(o) => colourOf(byId.get(o.calendarId))}
          onOpen={open}
          onMenu={eventMenu}
          onCreate={(d) => create(d + 9 * 3_600_000)}
          onDayClick={(d) => go('day', d)}
        />
      ) : null}
      {q === '' && view === 'agenda' ? (
        <Agenda
          occs={shown}
          start={start}
          end={end}
          colour={(o) => colourOf(byId.get(o.calendarId))}
          onOpen={open}
          onMenu={eventMenu}
        />
      ) : null}
      {editing !== null ? (
        <EventDialog
          initial={editing.form}
          existing={editing.event}
          recurring={editing.occ?.recurring ?? false}
          onClose={() => setEditing(null)}
          onSave={async (form, scope, send) => {
            if (editing.occ === null) await calendar.create(form, send)
            else await calendar.save(editing.occ, form, scope, send)
          }}
          readOnly={editing.occ !== null && !mayWrite(editing.occ.calendarId)}
          onDelete={
            editing.occ === null || !mayWrite(editing.occ.calendarId)
              ? null
              : (scope) => calendar.remove(editing.occ as Occurrence, scope)
          }
          onRsvp={
            editing.occ === null
              ? null
              : async (status) => {
                  await calendar.rsvp((editing.occ as Occurrence).baseId, status)
                  model.notify(`Reply sent: ${statusWords(status)}`)
                }
          }
        />
      ) : null}
      {drop !== null ? (
        <ScopeDialog
          verb={drop.verb}
          scopes={['this', 'following', 'all']}
          onPick={(scope) => {
            setDrop(null)
            report(drop.apply(scope))
          }}
          onClose={() => {
            setDrop(null)
            calendar.load().catch(() => {})
          }}
        />
      ) : null}
    </section>
  )
}

type EventMenu = (o: Occurrence) => (e: MouseEvent) => void

function occLabel(o: Occurrence): string {
  const title = o.event.title || '(No title)'
  if (o.allDay) return `${title}, all day`
  return `${title}, ${dayFullFmt.format(o.start)} ${timeFmt.format(o.start)} to ${timeFmt.format(o.end)}`
}

interface Drag {
  readonly occ: Occurrence
  readonly mode: 'move' | 'resize'
  readonly x: number
  readonly y: number
  /** Minutes moved, snapped. */
  readonly minutes: number
  readonly days: number
  readonly moved: boolean
}

/** Day and week views: an all-day row, then a time grid with drag to move and resize. */
function TimeGrid({
  days,
  occs,
  today,
  colour,
  onOpen,
  onMenu,
  onCreate,
  onDayClick,
  onMove,
  onResize,
}: {
  days: readonly number[]
  occs: readonly Occurrence[]
  today: number
  colour: (o: Occurrence) => string
  onOpen: (o: Occurrence) => void
  onMenu: EventMenu
  onCreate: (start: number, allDay?: boolean) => void
  onDayClick: (day: number) => void
  onMove: (o: Occurrence, start: number) => void
  onResize: (o: Occurrence, end: number) => void
}): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const columns = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  useEffect(() => {
    // open at 07:00, as a working day starts
    if (scroller.current) scroller.current.scrollTop = 7 * HOUR_PX
  }, [])
  const rows = layoutRow(occs, days)
  const lanes = Math.max(0, ...rows.map((r) => r.lane + 1))

  const begin = (e: PointerEvent, occ: Occurrence, mode: Drag['mode']): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag({ occ, mode, x: e.clientX, y: e.clientY, minutes: 0, days: 0, moved: false })
  }
  const track = (e: PointerEvent): void => {
    if (drag === null) return
    const width = (columns.current?.clientWidth ?? 1) / days.length
    const minutes = snap((e.clientY - drag.y) / PX_PER_MIN)
    const dayDelta = drag.mode === 'move' ? Math.round((e.clientX - drag.x) / width) : 0
    const moved = drag.moved || Math.abs(e.clientY - drag.y) > 4 || Math.abs(e.clientX - drag.x) > 4
    if (minutes !== drag.minutes || dayDelta !== drag.days || moved !== drag.moved)
      setDrag({ ...drag, minutes, days: dayDelta, moved })
  }
  const finish = (): void => {
    if (drag === null) return
    setDrag(null)
    const { occ, minutes, mode } = drag
    const delta = minutes * 60_000 + drag.days * DAY_MS
    if (!drag.moved) onOpen(occ)
    else if (delta !== 0 && mode === 'move') onMove(occ, occ.start + delta)
    else if (delta !== 0) onResize(occ, occ.end + delta)
  }
  const shift = (o: Occurrence): { start: number; end: number } => {
    if (drag === null || drag.occ.id !== o.id || !drag.moved) return { start: o.start, end: o.end }
    const delta = drag.minutes * 60_000 + drag.days * DAY_MS
    return drag.mode === 'move'
      ? { start: o.start + delta, end: o.end + delta }
      : { start: o.start, end: Math.max(o.start + 15 * 60_000, o.end + delta) }
  }
  const placed = occs.map((o) => ({ ...o, ...shift(o) }))

  return (
    <div class="cal-grid" style={{ '--days': days.length }}>
      <div class="cal-head">
        <div class="gutter" />
        {days.map((d) => (
          <button
            key={d}
            type="button"
            class={`day-head${d === today ? ' today' : ''}`}
            onClick={() => onDayClick(d)}
            aria-label={dayFullFmt.format(d)}
          >
            <span>{dayNameFmt.format(d)}</span> <strong>{new Date(d).getUTCDate()}</strong>
          </button>
        ))}
      </div>
      <div class="cal-allday" style={{ '--lanes': lanes }}>
        <div class="gutter muted small">all day</div>
        {days.map((d, i) => (
          <button
            key={d}
            type="button"
            class="allday-cell"
            style={{ gridColumn: i + 2 }}
            aria-label={`New all-day event on ${dayFullFmt.format(d)}`}
            onClick={() => onCreate(d, true)}
          />
        ))}
        {rows.map((r) => (
          <button
            key={r.occ.id}
            type="button"
            class="event-bar"
            style={{ gridColumn: `${r.first + 2} / span ${r.span}`, gridRow: r.lane + 1, '--c': colour(r.occ) }}
            aria-label={occLabel(r.occ)}
            onClick={() => onOpen(r.occ)}
            onContextMenu={onMenu(r.occ)}
          >
            {r.occ.event.title || '(No title)'}
          </button>
        ))}
      </div>
      <div class="cal-scroll" ref={scroller}>
        <div class="cal-body">
          <div class="gutter hours" aria-hidden="true">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} class="hour-label" style={{ top: `${h * HOUR_PX}px` }}>
                {h === 0 ? '' : hourFmt.format(Date.UTC(2000, 0, 1, h))}
              </span>
            ))}
          </div>
          <div class="cal-columns" ref={columns}>
            {days.map((d) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the keyboard creates events with `c` and the New event button
              <div
                key={d}
                class={`cal-col${d === today ? ' today' : ''}`}
                data-day={toDate(d)}
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return
                  const minutes = Math.floor(e.offsetY / PX_PER_MIN / 30) * 30
                  onCreate(d + minutes * 60_000)
                }}
              >
                {layoutDay(placed, d).map((b) => {
                  const o = occs.find((x) => x.id === b.occ.id) as Occurrence
                  return (
                    <button
                      key={b.occ.id}
                      type="button"
                      class={`event-box${b.height < 45 ? ' short' : ''}${drag?.occ.id === o.id && drag.moved ? ' dragging' : ''}`}
                      data-event={o.event.title}
                      style={{
                        top: `${b.top * PX_PER_MIN}px`,
                        height: `${b.height * PX_PER_MIN}px`,
                        left: `${(b.column / b.columns) * 100}%`,
                        width: `${100 / b.columns}%`,
                        '--c': colour(o),
                      }}
                      aria-label={occLabel(o)}
                      onContextMenu={onMenu(o)}
                      onPointerDown={(e) => begin(e, o, 'move')}
                      onPointerMove={track}
                      onPointerUp={finish}
                      onPointerCancel={() => setDrag(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onOpen(o)
                        }
                      }}
                    >
                      <span class="event-time">{timeFmt.format(b.occ.start)}</span>
                      <span class="event-title">{o.event.title || '(No title)'}</span>
                      <span
                        class="resize"
                        aria-hidden="true"
                        onPointerDown={(e) => begin(e, o, 'resize')}
                        onPointerMove={track}
                        onPointerUp={finish}
                      />
                    </button>
                  )
                })}
                {d === today ? <NowLine /> : null}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function NowLine(): JSX.Element {
  const { calendar } = useApp()
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000)
    return () => clearInterval(t)
  }, [])
  const minutes = nowMinutes(calendar.zone)
  return <div class="now-line" style={{ top: `${minutes * PX_PER_MIN}px` }} aria-hidden="true" />
}

function nowMinutes(zone: string): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(Date.now())
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0)
  return n('hour') * 60 + n('minute')
}

const MONTH_ROWS_SHOWN = 4

function MonthGrid({
  days,
  month,
  occs,
  today,
  colour,
  onOpen,
  onMenu,
  onCreate,
  onDayClick,
}: {
  days: readonly number[]
  month: number
  occs: readonly Occurrence[]
  today: number
  colour: (o: Occurrence) => string
  onOpen: (o: Occurrence) => void
  onMenu: EventMenu
  onCreate: (day: number) => void
  onDayClick: (day: number) => void
}): JSX.Element {
  return (
    <div class="cal-month" style={{ '--weeks': days.length / 7 }}>
      {days.slice(0, 7).map((d) => (
        <div key={`h${d}`} class="month-head muted">
          {dayNameFmt.format(d)}
        </div>
      ))}
      {days.map((d) => {
        const items = occs
          .filter((o) => overlaps(o, d, d + DAY_MS))
          .toSorted((a, b) => Number(inAllDayRow(b)) - Number(inAllDayRow(a)) || a.start - b.start)
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the keyboard creates events with `c` and the New event button
          <div
            key={d}
            class={`month-cell${new Date(d).getUTCMonth() === month ? '' : ' other'}${d === today ? ' today' : ''}`}
            data-day={toDate(d)}
            onClick={(e) => e.target === e.currentTarget && onCreate(d)}
          >
            <button type="button" class="link day-num" aria-label={dayFullFmt.format(d)} onClick={() => onDayClick(d)}>
              {new Date(d).getUTCDate()}
            </button>
            {items.slice(0, MONTH_ROWS_SHOWN).map((o) => (
              <button
                key={o.id}
                type="button"
                class={`month-event${inAllDayRow(o) ? ' allday' : ''}`}
                style={{ '--c': colour(o) }}
                aria-label={occLabel(o)}
                onClick={() => onOpen(o)}
                onContextMenu={onMenu(o)}
              >
                {inAllDayRow(o) ? null : <span class="event-time">{timeFmt.format(o.start)}</span>}{' '}
                {o.event.title || '(No title)'}
              </button>
            ))}
            {items.length > MONTH_ROWS_SHOWN ? (
              <button type="button" class="link more" onClick={() => onDayClick(d)}>
                {items.length - MONTH_ROWS_SHOWN} more
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

const dateFmt = fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

function SearchResults({
  q,
  found,
  colour,
  onOpen,
  onMenu,
}: {
  q: string
  found: readonly Occurrence[] | null
  colour: (o: Occurrence) => string
  onOpen: (o: Occurrence) => void
  onMenu: EventMenu
}): JSX.Element {
  return (
    <section class="cal-agenda" aria-label="Search results">
      <h3 class="muted">
        {found === null
          ? 'Searching…'
          : found.length === 0
            ? `No events match “${q}”`
            : `${found.length} ${found.length === 1 ? 'event matches' : 'events match'} “${q}”`}
      </h3>
      <ul>
        {(found ?? []).map((o) => (
          <li key={o.id}>
            <button
              type="button"
              class="agenda-event"
              style={{ '--c': colour(o) }}
              onClick={() => onOpen(o)}
              onContextMenu={onMenu(o)}
            >
              <span class="dot" aria-hidden="true" />
              <span class="agenda-time">
                {dateFmt.format(o.start)}
                {inAllDayRow(o) ? '' : `, ${timeFmt.format(o.start)}`}
              </span>
              <span class="event-title">{o.event.title || '(No title)'}</span>
              {Object.values(o.event.locations ?? {})[0]?.name ? (
                <span class="muted">{Object.values(o.event.locations ?? {})[0]?.name}</span>
              ) : null}
              {o.event.recurrenceRule ? <span class="muted small">repeats</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Agenda({
  occs,
  start,
  end,
  colour,
  onOpen,
  onMenu,
}: {
  occs: readonly Occurrence[]
  start: number
  end: number
  colour: (o: Occurrence) => string
  onOpen: (o: Occurrence) => void
  onMenu: EventMenu
}): JSX.Element {
  const list = agendaDays(occs, start, end)
  return (
    <div class="cal-agenda">
      {list.length === 0 ? <p class="muted">Nothing in the next 30 days.</p> : null}
      {list.map(({ day, items }) => (
        <section key={day} class="agenda-day" aria-label={dayFullFmt.format(day)}>
          <h3>{dayFullFmt.format(day)}</h3>
          <ul>
            {items.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  class="agenda-event"
                  style={{ '--c': colour(o) }}
                  onClick={() => onOpen(o)}
                  onContextMenu={onMenu(o)}
                >
                  <span class="dot" aria-hidden="true" />
                  <span class="agenda-time">
                    {inAllDayRow(o) ? 'All day' : `${timeFmt.format(o.start)} – ${timeFmt.format(o.end)}`}
                  </span>
                  <span class="event-title">{o.event.title || '(No title)'}</span>
                  {Object.values(o.event.locations ?? {})[0]?.name ? (
                    <span class="muted">{Object.values(o.event.locations ?? {})[0]?.name}</span>
                  ) : null}
                  {o.recurring ? <span class="muted small">repeats</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
