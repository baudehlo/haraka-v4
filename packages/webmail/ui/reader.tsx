import { Fragment, type JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { emptyDraft, forwardDraft, parseAddresses, replyDraft } from '../src/compose.ts'
import { displayName, formatSize, fullDate, hue, initials, linkify, quoteBlocks } from '../src/format.ts'
import type { Email, EmailAddress, EmailBodyPart } from '../src/jmap/types.ts'
import { previewKind } from '../src/preview.ts'
import { FRAME_SANDBOX } from '../src/sanitise.ts'
import { errorText, type MailModel } from '../src/state/mail.ts'
import { formatRoute } from '../src/routes.ts'
import { saveBlob, useApp, useStore } from './hooks.ts'
import { Icon } from './icons.tsx'
import { InviteCards } from './invite.tsx'
import { addressMenu, emlName, moveItems } from './mail-menus.tsx'
import { dropdown } from './shell.tsx'
import { contextMenu } from './menu.tsx'

export function Toolbar({ onMove }: { onMove: () => void }): JSX.Element {
  const ctx = useApp()
  const { model } = ctx
  const role = useStore(model.store, (s) => s.mailboxes.find((m) => m.id === s.view.mailboxId)?.role ?? null)
  const count = useStore(model.store, (s) => s.selected.size)
  useStore(model.store, (s) => s.cursor)
  useStore(model.store, (s) => s.version)
  // a shared folder: only what the owner allows (RFC 8621 §2 myRights)
  const rights = useStore(model.store, () => model.rights)
  const act = (fn: () => Promise<void>) => () => {
    fn().catch(() => {})
  }
  const anyUnread = model.targets().some((id) => model.row(model.indexOf(id))?.unread)
  return (
    <div class="toolbar" role="toolbar" aria-label="Actions">
      {count > 0 ? <span class="sel-count">{count} selected</span> : null}
      {rights.mayRemoveItems ? (
        <>
          <ToolButton icon="archive" label="Archive" keys="e" onClick={act(() => model.archive())} />
          <ToolButton icon="trash" label="Delete" keys="#" onClick={act(() => model.remove())} />
          {role !== 'junk' ? (
            <ToolButton icon="spam" label="Spam" keys="!" onClick={act(() => model.markSpam())} />
          ) : null}
          <button
            type="button"
            class="tool"
            title="Move to (m)"
            aria-haspopup="menu"
            onClick={(e) => {
              if (model.targets().length === 0) return
              dropdown(e, 'Move to', [
                ...moveItems(ctx, model.targets()),
                '-',
                { label: 'Choose a folder…', hint: 'm', run: onMove },
              ])
            }}
          >
            <Icon name="move" />
            <span class="tool-label">Move to</span>
            <Icon name="down" />
          </button>
        </>
      ) : null}
      {rights.maySetKeywords ? (
        <ToolButton icon="flag" label="Flag" keys="s" onClick={act(() => model.toggleFlag())} />
      ) : null}
      {rights.maySetSeen ? (
        <ToolButton
          icon="unread"
          label={anyUnread ? 'Mark read' : 'Mark unread'}
          keys={anyUnread ? 'Shift+I' : 'Shift+U'}
          onClick={act(() => model.toggleRead())}
        />
      ) : null}
      {count > 0 ? (
        <button type="button" class="link" onClick={() => model.clearSelection()}>
          Clear
        </button>
      ) : null}
    </div>
  )
}

/** A toolbar button with its icon and its name; the name hides on narrow screens. */
function ToolButton({
  icon,
  label,
  keys,
  onClick,
}: {
  icon: string
  label: string
  keys: string
  onClick: () => void
}): JSX.Element {
  return (
    <button type="button" class="tool" title={`${label} (${keys})`} aria-keyshortcuts={keys} onClick={onClick}>
      <Icon name={icon} />
      <span class="tool-label">{label}</span>
    </button>
  )
}

export function Reader({ onBack }: { onBack: () => void }): JSX.Element | null {
  const { model, compose } = useApp()
  const open = useStore(model.store, (s) => s.open)
  useStore(model.store, (s) => s.version)
  const identities = useStore(model.store, (s) => s.identities)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const threadId = open?.threadId
  const loaded = open !== null && !open.loading
  // Unread messages open expanded; captured once per thread, so marking them read does not fold them away.
  useEffect(() => {
    if (!loaded || open === null) return
    setExpanded(new Set(open.emailIds.filter((id) => !model.emails.get(id)?.keywords.$seen)))
  }, [threadId, loaded])
  if (open === null) return <div class="reader empty-reader">Select a conversation to read it</div>
  const emails = open.emailIds.flatMap((id) => model.emails.get(id) ?? [])
  const subject = emails[0]?.subject || '(no subject)'
  const last = emails.at(-1)
  const opts = { identities }
  return (
    <article class="reader" aria-label="Conversation">
      <header class="reader-head">
        <button type="button" class="icon-btn back" title="Back (u)" onClick={onBack}>
          <Icon name="back" label="Back" />
        </button>
        <h1 class="thread-subject">{subject}</h1>
      </header>
      {open.loading && emails.every((e) => e.bodyValues === undefined) ? <div class="loading">Loading…</div> : null}
      {emails.map((e) => {
        const isOpen = e === last || expanded.has(e.id) || e.bodyValues === undefined
        return (
          <MessageView
            key={e.id}
            email={e}
            expanded={isOpen}
            onToggle={() =>
              setExpanded((s) => {
                const n = new Set(s)
                if (n.has(e.id)) n.delete(e.id)
                else n.add(e.id)
                return n
              })
            }
          />
        )
      })}
      {last !== undefined ? (
        <div class="reply-bar">
          <button type="button" onClick={() => compose(replyDraft(last, false, opts))}>
            <Icon name="reply" /> Reply
          </button>
          <button type="button" onClick={() => compose(replyDraft(last, true, opts))}>
            <Icon name="replyAll" /> Reply all
          </button>
          <button type="button" onClick={() => compose(forwardDraft(last, opts))}>
            <Icon name="forward" /> Forward
          </button>
        </div>
      ) : null}
    </article>
  )
}

function MessageView({
  email,
  expanded,
  onToggle,
}: {
  email: Email
  expanded: boolean
  onToggle: () => void
}): JSX.Element {
  const ctx = useApp()
  const { model, contacts, compose, editDraft, navigate } = ctx
  const identities = useStore(model.store, (s) => s.identities)
  const from = email.from?.[0] ?? { name: null, email: '' }
  const isDraft = email.keywords.$draft === true
  return (
    <section class={`message${expanded ? ' expanded' : ''}`} data-email={email.id}>
      <button
        type="button"
        class="message-head"
        aria-expanded={expanded}
        onClick={onToggle}
        onContextMenu={contextMenu(displayName(from), () => (from.email ? addressMenu(ctx, from) : null))}
      >
        <span class="avatar" style={{ '--h': hue(from.email) }}>
          {initials(from)}
        </span>
        <span class="message-meta">
          <span class="line">
            <strong class="sender">{displayName(from)}</strong> <span class="addr">&lt;{from.email}&gt;</span>
          </span>
          {expanded ? null : <span class="line preview">{email.preview}</span>}
        </span>
        <time dateTime={email.receivedAt}>{fullDate(email.sentAt ?? email.receivedAt)}</time>
      </button>
      {expanded ? (
        <div class="recipients">
          to <People list={email.to} />
          {email.cc?.length ? (
            <>
              , cc <People list={email.cc} />
            </>
          ) : null}
        </div>
      ) : null}
      {expanded && email.bodyValues !== undefined ? (
        <>
          <div class="message-actions">
            {isDraft ? (
              <button type="button" class="link" onClick={() => editDraft(email.id)}>
                Edit draft
              </button>
            ) : (
              <>
                <button type="button" class="link" onClick={() => compose(replyDraft(email, false, { identities }))}>
                  Reply
                </button>
                <button type="button" class="link" onClick={() => compose(replyDraft(email, true, { identities }))}>
                  Reply all
                </button>
                <button type="button" class="link" onClick={() => compose(forwardDraft(email, { identities }))}>
                  Forward
                </button>
              </>
            )}
            {contacts.available && from.email && !isDraft ? (
              <button
                type="button"
                class="link"
                title={`Add ${from.email} to contacts`}
                onClick={() =>
                  contacts.addSender(from).then(
                    ({ id, created }) => {
                      model.notify(created ? `Added ${displayName(from)} to contacts` : 'Already in your contacts')
                      navigate(formatRoute({ kind: 'contacts', card: id }))
                    },
                    (err) => model.notify(errorText(err), true),
                  )
                }
              >
                Add to contacts
              </button>
            ) : null}
            <button
              type="button"
              class="link"
              title="Mark this message unread"
              onClick={() => model.setKeyword([email.id], '$seen', false, { thread: false })}
            >
              Mark unread
            </button>
            <button
              type="button"
              class="link"
              title="Download the original message (.eml)"
              onClick={() =>
                saveBlob(model, email.blobId, emlName(email.subject), 'message/rfc822').catch((err) =>
                  model.notify(String(err), true),
                )
              }
            >
              Download
            </button>
          </div>
          <Body email={email} />
          <InviteCards email={email} />
          <Attachments email={email} />
        </>
      ) : null}
    </section>
  )
}

/** A person in a message header: their name, with the menu for people (write to, invite, copy, add to contacts). */
function Person({ a }: { a: EmailAddress }): JSX.Element {
  const ctx = useApp()
  const menu = contextMenu(displayName(a), () => addressMenu(ctx, a))
  return (
    <button type="button" class="person" title={a.email} aria-haspopup="menu" onClick={menu} onContextMenu={menu}>
      {displayName(a)}
    </button>
  )
}

function People({ list }: { list: readonly EmailAddress[] | null | undefined }): JSX.Element {
  return (
    <>
      {(list ?? []).map((a, i) => (
        <Fragment key={`${i}${a.email}`}>
          {i > 0 ? ', ' : ''}
          <Person a={a} />
        </Fragment>
      ))}
    </>
  )
}

function partText(email: Email, parts: readonly EmailBodyPart[] | undefined, type: string): string | null {
  const list = (parts ?? []).filter((p) => p.type === type && p.partId !== null)
  if (list.length === 0) return null
  return list.map((p) => email.bodyValues?.[p.partId as string]?.value ?? '').join('\n')
}

function Body({ email }: { email: Email }): JSX.Element {
  const html = partText(email, email.htmlBody, 'text/html')
  if (html !== null) return <HtmlBody email={email} html={html} />
  const text = partText(email, email.textBody, 'text/plain') ?? ''
  return <PlainBody text={text} />
}

export function PlainBody({ text }: { text: string }): JSX.Element {
  const blocks = useMemo(() => quoteBlocks(text), [text])
  return (
    <div class="plain-body">
      {blocks.map((b, i) => {
        const content = linkify(b.text).map((s, j) =>
          'url' in s ? (
            <a key={j} href={s.url} target="_blank" rel="noopener noreferrer">
              {s.text}
            </a>
          ) : (
            s.text
          ),
        )
        if (b.level === 0) return <div key={i}>{content}</div>
        return (
          <details key={i} class="quote" style={{ '--level': b.level }}>
            <summary>Quoted text</summary>
            <blockquote>{content}</blockquote>
          </details>
        )
      })}
    </div>
  )
}

function HtmlBody({ email, html }: { email: Email; html: string }): JSX.Element {
  const { model, sanitise, compose } = useApp()
  const identities = useStore(model.store, (s) => s.identities)
  const [allowRemote, setAllowRemote] = useState(false)
  const [cids, setCids] = useState<ReadonlyMap<string, string>>(new Map())
  const ref = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const parts = [...(email.attachments ?? []), ...(email.htmlBody ?? [])].filter((p) => p.cid && p.blobId)
    if (parts.length === 0) return
    let alive = true
    const urls: string[] = []
    Promise.all(
      parts.map(async (p) => {
        const blob = await model.client.download(p.blobId as string, p.name ?? 'inline', p.type)
        const url = URL.createObjectURL(blob)
        urls.push(url)
        return [(p.cid as string).replace(/^<|>$/g, ''), url] as const
      }),
    )
      .then((pairs) => alive && setCids(new Map(pairs)))
      .catch(() => {})
    return () => {
      alive = false
      for (const u of urls) URL.revokeObjectURL(u)
    }
  }, [email, model])

  const result = useMemo(
    () => sanitise(html, { allowRemote, cid: (id) => cids.get(id) }),
    [html, allowRemote, cids, sanitise],
  )

  const onLoad = (): void => {
    const frame = ref.current
    const doc = frame?.contentDocument
    if (frame === null || doc === null || doc === undefined) return
    const fit = (): void => {
      frame.style.height = `${doc.documentElement.scrollHeight + 2}px`
    }
    fit()
    new ResizeObserver(fit).observe(doc.documentElement)
    for (const img of Array.from(doc.images)) img.addEventListener('load', fit)
    doc.addEventListener('click', (e) => {
      const a = (e.target as Element | null)?.closest?.('a')
      const href = a?.getAttribute('href') ?? ''
      if (!href.toLowerCase().startsWith('mailto:')) return
      e.preventDefault()
      const to = decodeURIComponent(href.slice(7).split('?')[0] ?? '')
      compose({
        ...emptyDraft(identities[0]),
        to: parseAddresses(to)
          .map((x) => x.email)
          .join(', '),
      })
    })
  }

  return (
    <div class="html-body">
      {result.remoteBlocked > 0 ? (
        <div class="remote-bar">
          <Icon name="image" /> Remote images are blocked to protect your privacy.
          <button type="button" class="link" onClick={() => setAllowRemote(true)}>
            Load images
          </button>
        </div>
      ) : null}
      <iframe
        ref={ref}
        title="Message body"
        sandbox={FRAME_SANDBOX}
        srcDoc={result.document}
        onLoad={onLoad}
        referrerpolicy="no-referrer"
      />
    </div>
  )
}

function Attachments({ email }: { email: Email }): JSX.Element | null {
  const { model } = useApp()
  const list = (email.attachments ?? []).filter((a) => a.disposition !== 'inline' || !a.cid)
  if (list.length === 0) return null
  return (
    <ul class="attachments" aria-label="Attachments">
      {list.map((a) => (
        <li key={a.partId ?? a.blobId}>
          {a.blobId && previewKind(a.type, a.size) === 'image' ? (
            <ImagePreview blobId={a.blobId} name={a.name ?? 'image'} type={a.type} />
          ) : null}
          <button
            type="button"
            class="attachment"
            onClick={() => {
              if (a.blobId)
                saveBlob(model, a.blobId, a.name ?? 'attachment', a.type).catch((err) =>
                  model.notify(String(err), true),
                )
            }}
          >
            <Icon name="attach" /> <span class="att-name">{a.name ?? 'attachment'}</span>{' '}
            <span class="muted">{formatSize(a.size)}</span>
          </button>
          {a.blobId && previewKind(a.type, a.size) === 'pdf' ? (
            <button
              type="button"
              class="link"
              onClick={() => {
                openPdf(model, a.blobId as string, a.name ?? 'document.pdf').catch((err) =>
                  model.notify(String(err), true),
                )
              }}
            >
              Preview
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** A thumbnail from the bytes fetched through the client; `<img>` never runs script. Click to see it larger. */
function ImagePreview({ blobId, name, type }: { blobId: string; name: string; type: string }): JSX.Element | null {
  const { model } = useApp()
  const [url, setUrl] = useState<string | null>(null)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let made: string | null = null
    let alive = true
    model.client.download(blobId, name, type).then(
      (blob) => {
        made = URL.createObjectURL(blob)
        if (alive) setUrl(made)
      },
      () => {},
    )
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [blobId, model])
  if (url === null) return null
  return (
    <>
      <button type="button" class="thumb" aria-label={`Preview ${name}`} onClick={() => setBig(true)}>
        <img src={url} alt={name} />
      </button>
      {big ? (
        // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a modal dialog natively
        <dialog
          class="dialog lightbox"
          open
          aria-label={name}
          onClick={() => setBig(false)}
          onClose={() => setBig(false)}
        >
          <img src={url} alt={name} />
        </dialog>
      ) : null}
    </>
  )
}

/**
 * PDF opens in the browser's own viewer in a new tab. The bytes are re-typed as application/pdf, so a mislabelled
 * part can never be rendered as a page of this origin.
 */
async function openPdf(model: MailModel, blobId: string, name: string): Promise<void> {
  const blob = await model.client.download(blobId, name, 'application/pdf')
  const url = URL.createObjectURL(new Blob([await blob.arrayBuffer()], { type: 'application/pdf' }))
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
