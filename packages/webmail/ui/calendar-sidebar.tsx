import type { JSX } from 'preact'
import { errorText } from '../src/state/mail.ts'
import { colourOf } from './calendar.tsx'
import { useApp, useStore } from './hooks.ts'
import { Icon } from './icons.tsx'
import { ShareButton } from './sharing.tsx'

const PALETTE = ['#2f6fde', '#2e7d32', '#c62828', '#ef6c00', '#6a1b9a', '#00838f', '#ad1457', '#5d4037']

/** The calendars: show/hide, colour, rename, new and delete. */
export function CalendarList(): JSX.Element {
  const { calendar, model } = useApp()
  const calendars = useStore(calendar.store, (s) => s.calendars)
  const report = (p: Promise<unknown>): void => {
    p.catch((err) => model.notify(errorText(err), true))
  }
  return (
    <div class="calendar-list">
      <h3 class="side-head">Calendars</h3>
      <ul class="folders">
        {calendars.map((c) => (
          <li key={c.id} class="folder cal-item" data-calendar={c.name}>
            <label class="check cal-toggle">
              <input
                type="checkbox"
                checked={c.isVisible}
                style={{ accentColor: colourOf(c) }}
                onChange={(e) => report(calendar.updateCalendar(c.id, { isVisible: e.currentTarget.checked }))}
              />
              <span class="name">{c.name}</span>
            </label>
            <input
              type="color"
              class="swatch"
              aria-label={`Colour of ${c.name}`}
              value={/^#[0-9a-f]{6}$/i.test(c.color ?? '') ? (c.color as string) : PALETTE[0]}
              onChange={(e) => report(calendar.updateCalendar(c.id, { color: e.currentTarget.value }))}
            />
            {c.myRights?.mayShare ? (
              <ShareButton
                target={{ kind: 'calendar', accountId: calendar.client.accountId, id: c.id, name: c.name }}
              />
            ) : null}
            <button
              type="button"
              class="icon-btn folder-delete"
              title={`Rename ${c.name}`}
              onClick={() => {
                const name = window.prompt('Calendar name', c.name)?.trim()
                if (name && name !== c.name) report(calendar.updateCalendar(c.id, { name }))
              }}
            >
              <Icon name="drafts" label={`Rename ${c.name}`} />
            </button>
            {c.isDefault ? null : (
              <button
                type="button"
                class="icon-btn folder-delete"
                title={`Delete ${c.name}`}
                onClick={() => {
                  if (window.confirm(`Delete the calendar "${c.name}" and all its events?`))
                    report(calendar.destroyCalendar(c.id))
                }}
              >
                <Icon name="close" label={`Delete ${c.name}`} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <button
        type="button"
        class="link new-folder"
        onClick={() => {
          const name = window.prompt('New calendar name')?.trim()
          if (name) report(calendar.createCalendar(name, PALETTE[calendars.length % PALETTE.length] as string))
        }}
      >
        <Icon name="plus" /> New calendar
      </button>
      <p class="muted small tz-note">Times shown in {calendar.zone}</p>
    </div>
  )
}
