import type { JSX } from 'preact'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { displayName, hue, initials, listDate, snippetSegments } from '../src/format.ts'
import { formatRoute } from '../src/routes.ts'
import { PAGE, type Row } from '../src/state/mail.ts'
import { useApp, useStore } from './hooks.ts'
import { Icon } from './icons.tsx'
import { rowMenu } from './mail-menus.tsx'
import { contextMenu } from './menu.tsx'
import { DRAG_TYPE } from './sidebar.tsx'

export const ROW_HEIGHT = 64
const OVERSCAN = 8

/**
 * A virtual list: only the rows in view (plus overscan) exist in the DOM, positioned with transforms inside a
 * spacer as tall as the whole list, so 10k conversations scroll like 30.
 */
export function MessageList(): JSX.Element {
  const ctx = useApp()
  const { model, navigate, editDraft } = ctx
  const total = useStore(model.store, (s) => s.list.total)
  const loaded = useStore(model.store, (s) => s.list.loaded)
  const key = useStore(model.store, (s) => s.list.key)
  useStore(model.store, (s) => s.version)
  useStore(model.store, (s) => s.list.ids)
  const cursor = useStore(model.store, (s) => s.cursor)
  const selected = useStore(model.store, (s) => s.selected)
  const openThread = useStore(model.store, (s) => s.open?.threadId ?? null)
  const view = useStore(model.store, (s) => s.view)
  const errors = useStore(model.store, (s) => s.list.errors)
  const ref = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState({ start: 0, end: 30 })
  const frame = useRef(0)

  const measure = useCallback(() => {
    const el = ref.current
    if (el === null) return
    const start = Math.max(0, Math.floor(el.scrollTop / ROW_HEIGHT) - OVERSCAN)
    const end = Math.ceil((el.scrollTop + el.clientHeight) / ROW_HEIGHT) + OVERSCAN
    setRange((r) => (r.start === start && r.end === end ? r : { start, end }))
  }, [])

  useLayoutEffect(() => {
    if (ref.current !== null) ref.current.scrollTop = 0
    measure()
  }, [key, measure])

  useEffect(() => {
    const el = ref.current
    if (el === null) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure])

  useEffect(() => {
    model.ensureRange(range.start, range.end + PAGE / 2).catch(() => {})
  }, [range, total, model])

  // Keep the cursor row in view when the keyboard moves it.
  useEffect(() => {
    const el = ref.current
    if (el === null || cursor === null) return
    const i = model.indexOf(cursor)
    if (i === -1) return
    const top = i * ROW_HEIGHT
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight
  }, [cursor, model])

  const onScroll = (): void => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(measure)
  }

  const click = (row: Row, e: MouseEvent): void => {
    const id = row.email.id
    if (e.shiftKey) model.selectRange(id)
    else if (e.metaKey || e.ctrlKey) model.toggleSelect(id)
    else {
      model.clearSelection()
      model.setCursor(id)
      if (row.email.keywords.$draft === true && view.search === '' && model.mailbox('drafts')?.id === view.mailboxId) {
        editDraft(id).catch(() => {})
        return
      }
      navigate(formatRoute({ kind: 'mail', mailboxId: view.mailboxId, search: view.search, thread: id }))
    }
  }

  const rows: JSX.Element[] = []
  const end = Math.min(range.end, total)
  for (let i = range.start; i < end; i++) {
    const row = model.row(i)
    const style = { transform: `translateY(${i * ROW_HEIGHT}px)` }
    if (row === undefined) {
      rows.push(<div key={`p${i}`} class="row placeholder" style={style} aria-hidden="true" />)
      continue
    }
    const id = row.email.id
    const isSel = selected.has(id)
    const from = row.email.from?.[0] ?? { name: null, email: '' }
    rows.push(
      <div
        key={id}
        role="option"
        aria-selected={isSel}
        data-id={id}
        class={`row${row.unread ? ' unread' : ''}${isSel ? ' selected' : ''}${cursor === id ? ' cursor' : ''}${openThread === row.email.threadId ? ' open' : ''}`}
        style={style}
        tabIndex={-1}
        draggable
        data-menu-default={cursor === id ? '' : undefined}
        onContextMenu={contextMenu('Conversation', () => {
          // a right-click on a row outside the selection acts on that row alone
          if (!selected.has(id)) {
            model.clearSelection()
            model.setCursor(id)
          }
          return rowMenu(ctx, row)
        })}
        onKeyDown={(e) => {
          if (e.key === ' ') {
            e.preventDefault()
            model.toggleSelect(id)
          }
        }}
        onDragStart={(e) => {
          const ids = isSel ? [...selected] : [id]
          e.dataTransfer?.setData(DRAG_TYPE, JSON.stringify(ids))
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
        }}
        onClick={(e) => click(row, e)}
      >
        <button
          type="button"
          class="avatar"
          style={{ '--h': hue(from.email) }}
          aria-label={isSel ? 'Deselect' : 'Select'}
          onClick={(e) => {
            e.stopPropagation()
            model.toggleSelect(id)
          }}
        >
          {isSel ? '✓' : initials(from)}
        </button>
        <div class="row-main">
          <div class="row-top">
            <span class="from">{displayName(from)}</span>
            {row.count > 1 ? <span class="thread-count">{row.count}</span> : null}
            <span class="row-icons">
              {row.email.hasAttachment ? <Icon name="attach" label="Has attachment" /> : null}
              {row.flagged ? (
                <span class="flag" title="Flagged">
                  ⚑
                </span>
              ) : null}
            </span>
            <time dateTime={row.email.receivedAt}>{listDate(row.email.receivedAt)}</time>
          </div>
          <div class="row-bottom">
            <span class="subject">
              {row.snippet?.subject ? <Marked snippet={row.snippet.subject} /> : row.email.subject || '(no subject)'}
            </span>
            <span class="preview">
              {' '}
              {row.snippet?.preview ? <Marked snippet={row.snippet.preview} /> : row.email.preview}
            </span>
          </div>
        </div>
      </div>,
    )
  }

  return (
    <section class="list-pane" aria-label="Conversations">
      {errors.length ? <div class="search-errors">{errors.join('; ')}</div> : null}
      <div class="list" ref={ref} onScroll={onScroll} role="listbox" aria-multiselectable="true" tabIndex={-1}>
        <div class="spacer" style={{ height: `${total * ROW_HEIGHT}px` }}>
          {rows}
        </div>
        {loaded && total === 0 ? (
          <div class="empty">{view.search ? 'No messages match your search' : 'No messages'}</div>
        ) : null}
      </div>
    </section>
  )
}

function Marked({ snippet }: { snippet: string }): JSX.Element {
  return <>{snippetSegments(snippet).map((s, i) => (s.mark ? <mark key={i}>{s.text}</mark> : s.text))}</>
}
