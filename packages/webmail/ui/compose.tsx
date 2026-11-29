import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { formatSize } from '../src/format.ts'
import type { ComposeController } from '../src/state/compose.ts'
import { useApp, useStore } from './hooks.ts'
import { Icon } from './icons.tsx'

export function ComposePane({ c, onClose }: { c: ComposeController; onClose: () => void }): JSX.Element {
  const { model } = useApp()
  const s = useStore(c.store, (x) => x)
  const identities = useStore(model.store, (x) => x.identities)
  const [showCc, setShowCc] = useState(s.draft.cc !== '' || s.draft.bcc !== '')
  const [dragging, setDragging] = useState(false)
  const [now, setNow] = useState(Date.now())
  const files = useRef<HTMLInputElement>(null)
  const first = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (s.draft.to === '') first.current?.focus()
    else {
      body.current?.focus()
      body.current?.setSelectionRange(0, 0)
    }
  }, [])

  useEffect(() => {
    if (s.status === 'sent' || s.status === 'closed') onClose()
  }, [s.status, onClose])

  useEffect(() => {
    if (s.status !== 'scheduled') return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [s.status])

  const field = (name: 'to' | 'cc' | 'bcc' | 'subject') => ({
    value: s.draft[name],
    onInput: (e: Event) => c.update({ [name]: (e.currentTarget as HTMLInputElement).value }),
  })

  const addFiles = (list: FileList | null | undefined): void => {
    for (const f of Array.from(list ?? [])) c.attach(f, f.name).catch(() => {})
  }

  if (s.status === 'scheduled' || s.status === 'sending') {
    const left = Math.max(0, Math.ceil(((s.sendAt ?? now) - now) / 1000))
    return (
      <section class="compose sending" aria-label="Sending">
        <p class="send-status">{s.status === 'sending' ? 'Sending…' : `Sending in ${left}s`}</p>
        {s.status === 'scheduled' ? (
          <button type="button" class="primary" onClick={() => c.undoSend()}>
            Undo send
          </button>
        ) : null}
      </section>
    )
  }

  return (
    <section
      class={`compose${dragging ? ' dragging' : ''}`}
      aria-label="Compose"
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer?.files.length) return
        e.preventDefault()
        setDragging(false)
        addFiles(e.dataTransfer.files)
      }}
    >
      <header class="compose-head">
        <h2>{s.draft.subject || 'New message'}</h2>
        <span class="save-state" aria-live="polite">
          {s.saving ? 'Saving…' : s.savedId !== null && !s.dirty ? 'Draft saved' : ''}
        </span>
        <button type="button" class="icon-btn" title="Close (Esc)" onClick={() => c.close()}>
          <Icon name="close" label="Close" />
        </button>
      </header>
      <div class="compose-fields">
        {identities.length > 1 ? (
          <label>
            <span>From</span>
            <select value={s.draft.identityId ?? ''} onChange={(e) => c.update({ identityId: e.currentTarget.value })}>
              {identities.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name ? `${i.name} <${i.email}>` : i.email}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          <span>To</span>
          <input ref={first} type="text" name="to" autocomplete="off" {...field('to')} />
          {!showCc ? (
            <button type="button" class="link" onClick={() => setShowCc(true)}>
              Cc/Bcc
            </button>
          ) : null}
        </label>
        {showCc ? (
          <>
            <label>
              <span>Cc</span>
              <input type="text" name="cc" autocomplete="off" {...field('cc')} />
            </label>
            <label>
              <span>Bcc</span>
              <input type="text" name="bcc" autocomplete="off" {...field('bcc')} />
            </label>
          </>
        ) : null}
        <label>
          <span>Subject</span>
          <input type="text" name="subject" {...field('subject')} />
        </label>
      </div>
      <textarea
        ref={body}
        class="compose-body"
        name="body"
        aria-label="Message"
        value={s.draft.body}
        onInput={(e) => c.update({ body: e.currentTarget.value })}
      />
      {s.draft.attachments.length || s.uploads ? (
        <ul class="attachments">
          {s.draft.attachments.map((a) => (
            <li key={a.blobId} class="attachment">
              <Icon name="attach" /> <span class="att-name">{a.name}</span>{' '}
              <span class="muted">{formatSize(a.size)}</span>
              <button
                type="button"
                class="icon-btn"
                title={`Remove ${a.name}`}
                onClick={() => c.removeAttachment(a.blobId)}
              >
                <Icon name="close" label="Remove" />
              </button>
            </li>
          ))}
          {s.uploads ? <li class="muted">Uploading {s.uploads}…</li> : null}
        </ul>
      ) : null}
      {s.error ? (
        <p class="error" role="alert">
          {s.error}
        </p>
      ) : null}
      <footer class="compose-foot">
        <button type="button" class="primary" onClick={() => c.send()} title="Send (Ctrl+Enter)">
          Send
        </button>
        <button type="button" onClick={() => files.current?.click()}>
          <Icon name="attach" /> Attach
        </button>
        <input ref={files} type="file" multiple hidden onChange={(e) => addFiles(e.currentTarget.files)} />
        <span class="grow" />
        <button type="button" class="link danger" onClick={() => c.discard()}>
          Discard
        </button>
      </footer>
    </section>
  )
}
