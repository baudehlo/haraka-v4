import type { JSX } from 'preact'
import { useState } from 'preact/hooks'
import { isDescendant } from '../src/state/mailboxes.ts'
import { emptyDraft } from '../src/compose.ts'
import { formatSize } from '../src/format.ts'
import { maxDelayedSend } from '../src/state/mail.ts'
import { CalendarList } from './calendar-sidebar.tsx'
import { AddressBookList } from './contacts.tsx'
import { Icon, roleIcon } from './icons.tsx'
import { useApp, useStore } from './hooks.ts'
import { folderMenu } from './mail-menus.tsx'
import { contextMenu, copyText, openInNewTab } from './menu.tsx'
import { openShare, ShareButton, SharedAddressBooks, SharedCalendars, SharedFolders } from './sharing.tsx'
import type { Route } from '../src/routes.ts'

export const DRAG_TYPE = 'application/x-webmail-emails'
const FOLDER_DRAG = 'application/x-webmail-folder'

export type Section = 'mail' | 'calendar' | 'contacts'

/** Mail, Calendar, Contacts: the calendar and contacts only when the session offers them. */
function AppSwitch({ section, onPick }: { section: Section; onPick: () => void }): JSX.Element | null {
  const { calendar, contacts, navigate, own } = useApp()
  const apps: [Section, string, string][] = [['mail', 'Mail', '#/']]
  if (calendar.available) apps.push(['calendar', 'Calendar', '#/calendar'])
  if (contacts.available) apps.push(['contacts', 'Contacts', '#/contacts'])
  if (apps.length === 1) return null
  return (
    <div class="apps" role="tablist" aria-label="Apps">
      {apps.map(([s, label, hash]) => (
        <button
          key={s}
          type="button"
          role="tab"
          aria-selected={s === section}
          class={s === section ? 'current' : ''}
          onClick={() => {
            navigate(hash)
            onPick()
          }}
          onContextMenu={contextMenu(label, () => [
            { label: `Open ${label}`, icon: s, run: () => navigate(hash) },
            { label: 'Open in new tab', run: () => openInNewTab(hash) },
            {
              label: 'Copy link',
              run: () => copyText(new URL(hash, location.href).href, own.notify.bind(own), 'Link'),
            },
          ])}
        >
          <Icon name={s} /> {label}
        </button>
      ))}
    </div>
  )
}

export function Sidebar({
  route,
  section,
  onPick,
}: {
  route: Route
  section: Section
  onPick: () => void
}): JSX.Element {
  if (section === 'calendar')
    return (
      <nav class="sidebar" aria-label="Calendars">
        <AppSwitch section={section} onPick={onPick} />
        {route.account === undefined ? <CalendarList /> : <OwnLink section={section} />}
        <SharedCalendars route={route} />
      </nav>
    )
  if (section === 'contacts')
    return (
      <nav class="sidebar" aria-label="Address books">
        <AppSwitch section={section} onPick={onPick} />
        {route.account === undefined ? <AddressBookList /> : <OwnLink section={section} />}
        <SharedAddressBooks route={route} />
      </nav>
    )
  return <MailSidebar route={route} section={section} onPick={onPick} />
}

/** Back to the user's own calendars or contacts from another account's. */
function OwnLink({ section }: { section: 'calendar' | 'contacts' }): JSX.Element {
  const { navigate } = useApp()
  return (
    <button type="button" class="link new-folder" onClick={() => navigate(`#/${section}`)}>
      <Icon name={section} /> {section === 'calendar' ? 'My calendars' : 'My contacts'}
    </button>
  )
}

function MailSidebar({ route, section, onPick }: { route: Route; section: Section; onPick: () => void }): JSX.Element {
  const ctx = useApp()
  const { model, compose, navigate } = ctx
  const tree = useStore(model.store, (s) => s.tree)
  const mailboxes = useStore(model.store, (s) => s.mailboxes)
  const shownHere = useStore(model.store, (s) => (s.view.search === '' ? s.view.mailboxId : null))
  const current = route.account === undefined ? shownHere : null
  const identities = useStore(model.store, (s) => s.identities)
  const quota = useStore(model.store, (s) => s.quota)
  const [over, setOver] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)

  const drop =
    (id: string) =>
    (e: DragEvent): void => {
      e.preventDefault()
      setOver(null)
      const emails = e.dataTransfer?.getData(DRAG_TYPE)
      const folder = e.dataTransfer?.getData(FOLDER_DRAG)
      if (emails) model.move(JSON.parse(emails) as string[], id).catch(() => {})
      else if (folder && folder !== id && !isDescendant(mailboxes, id, folder))
        model.updateMailbox(folder, { parentId: id }).catch(() => {})
    }

  const newFolder = async (parentId: string | null = null): Promise<void> => {
    const name = window.prompt('New folder name')?.trim()
    if (name) await model.createMailbox(name, parentId)
  }

  return (
    <nav class="sidebar" aria-label="Folders">
      <AppSwitch section={section} onPick={onPick} />
      <button type="button" class="primary compose-btn" onClick={() => compose(emptyDraft(identities[0]))}>
        <Icon name="compose" /> Compose
      </button>
      <ul class="folders">
        {tree.map(({ mailbox: m, depth }) => (
          <li
            key={m.id}
            class={`folder${current === m.id ? ' current' : ''}${over === m.id ? ' drop' : ''}`}
            style={{ paddingLeft: `${0.25 + depth * 1}rem` }}
            data-role={m.role ?? undefined}
            data-mailbox={m.name}
            draggable={m.role === null && editing !== m.id}
            onDragStart={(e) => e.dataTransfer?.setData(FOLDER_DRAG, m.id)}
            onDragOver={(e) => {
              const types = e.dataTransfer?.types ?? []
              if (types.includes(DRAG_TYPE) || types.includes(FOLDER_DRAG)) {
                e.preventDefault()
                setOver(m.id)
              }
            }}
            onDragLeave={() => setOver((o) => (o === m.id ? null : o))}
            onDrop={drop(m.id)}
            onContextMenu={contextMenu(m.name, () =>
              editing === m.id
                ? null
                : folderMenu(ctx, m, {
                    onRename: () => setEditing(m.id),
                    onShare: m.myRights?.mayShare
                      ? () => openShare({ kind: 'mailbox', accountId: model.client.accountId, id: m.id, name: m.name })
                      : null,
                    onNewFolder: (parentId) => {
                      newFolder(parentId).catch(() => {})
                    },
                  }),
            )}
          >
            {editing === m.id ? (
              <input
                class="rename"
                aria-label="Folder name"
                value={m.name}
                ref={(el) => el?.focus()}
                onKeyDown={(e) => {
                  const el = e.currentTarget
                  if (e.key === 'Enter') {
                    setEditing(null)
                    if (el.value.trim() && el.value !== m.name) model.updateMailbox(m.id, { name: el.value.trim() })
                  } else if (e.key === 'Escape') setEditing(null)
                }}
                onBlur={() => setEditing(null)}
              />
            ) : (
              <button
                type="button"
                class="folder-link"
                aria-current={current === m.id ? 'page' : undefined}
                onClick={() => {
                  navigate(`#/mailbox/${m.id}`)
                  onPick()
                }}
                onDblClick={() => m.role === null && setEditing(m.id)}
              >
                <Icon name={roleIcon(m.role)} />
                <span class="name">{m.name}</span>
                {m.unreadThreads > 0 && m.role !== 'sent' && m.role !== 'drafts' ? (
                  <span class="count" title={`${m.unreadThreads} unread`}>
                    {m.unreadThreads}
                  </span>
                ) : m.role === 'drafts' && m.totalEmails > 0 ? (
                  <span class="count muted">{m.totalEmails}</span>
                ) : null}
              </button>
            )}
            {m.myRights?.mayShare && editing !== m.id ? (
              <ShareButton target={{ kind: 'mailbox', accountId: model.client.accountId, id: m.id, name: m.name }} />
            ) : null}
            {m.role === null && editing !== m.id ? (
              <button
                type="button"
                class="icon-btn folder-delete"
                title={`Delete ${m.name}`}
                onClick={() => {
                  if (window.confirm(`Delete the folder "${m.name}"?`)) model.destroyMailbox(m.id)
                }}
              >
                <Icon name="close" label={`Delete ${m.name}`} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <SharedFolders route={route} />
      {maxDelayedSend(model) > 0 ? (
        <button
          type="button"
          class="link new-folder"
          onClick={() => {
            navigate('#/scheduled')
            onPick()
          }}
        >
          <Icon name="sent" /> Scheduled
        </button>
      ) : null}
      <button type="button" class="link new-folder" onClick={() => newFolder()}>
        <Icon name="plus" /> New folder
      </button>
      {quota !== null ? (
        <div class="quota" title={`${formatSize(quota.used)} of ${formatSize(quota.limit)}`}>
          <meter min={0} max={quota.limit} value={quota.used} high={quota.limit * 0.9} />
          <span class="muted">
            {formatSize(quota.used)} of {formatSize(quota.limit)} used
          </span>
        </div>
      ) : null}
    </nav>
  )
}
