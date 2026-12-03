import type { ComponentChildren, JSX } from 'preact'
import { useState } from 'preact/hooks'
import { Icon } from './icons.tsx'

export function ErrorText({ error }: { error: string | null | undefined }): JSX.Element | null {
  if (!error) return null
  return (
    <p class="error" role="alert">
      {error}
    </p>
  )
}

export function Loading({ what }: { what: string }): JSX.Element {
  return (
    <p class="loading muted" role="status">
      Loading {what}…
    </p>
  )
}

/** Copies `text` and says so; `label` names what is copied for screen readers. */
export function CopyButton({ text, label }: { text: string; label: string }): JSX.Element {
  const [done, setDone] = useState(false)
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(text)
    setDone(true)
    setTimeout(() => setDone(false), 1500)
  }
  return (
    <button
      type="button"
      class={done ? 'ghost small copy-btn copied' : 'ghost small copy-btn'}
      aria-label={`Copy ${label}`}
      onClick={copy}
    >
      <Icon name={done ? 'check' : 'copy'} />
      <span>{done ? 'Copied' : 'Copy'}</span>
    </button>
  )
}

/** A destructive action asks once inline: the first click shows Confirm/Cancel. */
export function ConfirmButton({
  label,
  confirm,
  onConfirm,
  disabled,
  class: cls,
}: {
  label: string
  /** The question, e.g. `Delete example.com?` */
  confirm: string
  onConfirm: () => void | Promise<unknown>
  disabled?: boolean
  class?: string
}): JSX.Element {
  const [asking, setAsking] = useState(false)
  if (!asking)
    return (
      <button type="button" class={cls ?? 'danger small'} disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    )
  return (
    <span class="confirm">
      <span class="confirm-prompt">{confirm}</span>
      <span class="confirm-actions">
        <button
          type="button"
          class="danger-solid small"
          onClick={async () => {
            setAsking(false)
            await onConfirm()
          }}
        >
          Confirm
        </button>
        <button type="button" class="small" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </span>
    </span>
  )
}

export function Badge({ kind, children }: { kind: string; children: ComponentChildren }): JSX.Element {
  return <span class={`badge badge-${kind}`}>{children}</span>
}

export function Page({
  title,
  actions,
  children,
}: {
  title: string
  actions?: ComponentChildren
  children: ComponentChildren
}): JSX.Element {
  return (
    <section class="page" aria-labelledby="page-title">
      <header class="page-head">
        <h1 id="page-title" tabIndex={-1}>
          {title}
        </h1>
        {actions ? <div class="page-actions">{actions}</div> : null}
      </header>
      {children}
    </section>
  )
}

export function Card({ title, children }: { title: string; children: ComponentChildren }): JSX.Element {
  const id = `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  return (
    <section class="card" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  )
}

/** Tables scroll sideways on narrow screens instead of squeezing their columns. */
export function Table({ label, children }: { label: string; children: ComponentChildren }): JSX.Element {
  return (
    <div class="table-wrap">
      <table aria-label={label}>{children}</table>
    </div>
  )
}
