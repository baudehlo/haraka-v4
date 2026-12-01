import type { JSX } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import {
  type AddressForm,
  type AddressBook,
  type Card,
  type CardForm,
  cardErrors,
  cardForm,
  displayName,
  emptyCardForm,
  initialsOf,
  photoOf,
} from '../src/card.ts'
import { emptyDraft, formatAddress } from '../src/compose.ts'
import { hue } from '../src/format.ts'
import type { Command } from '../src/keys.ts'
import { formatRoute } from '../src/routes.ts'
import { errorText } from '../src/state/mail.ts'
import { useApp, useStore } from './hooks.ts'
import { newEventFor } from './calendar.tsx'
import { Icon } from './icons.tsx'
import { contextMenu, copyText, openInNewTab } from './menu.tsx'
import { openShare, ShareButton } from './sharing.tsx'

const LABELS: Readonly<Record<string, string>> = { '': 'Other', work: 'Work', private: 'Home', mobile: 'Mobile' }
const EMPTY_ADDRESS: AddressForm = { street: '', locality: '', region: '', postcode: '', country: '' }

/** A card's photo (a `data:` URI, or the blob fetched through the client), else its initials. */
export function Avatar({ card, size = 36 }: { card: Card; size?: number }): JSX.Element {
  const { model } = useApp()
  const photo = photoOf(card)
  const [src, setSrc] = useState<string | null>(photo?.uri ?? null)
  useEffect(() => {
    if (photo?.uri) return setSrc(photo.uri)
    if (!photo?.blobId) return setSrc(null)
    let url: string | null = null
    model.client.download(photo.blobId, 'photo', photo.type).then(
      (b) => {
        url = URL.createObjectURL(b)
        setSrc(url)
      },
      () => setSrc(null),
    )
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [photo?.uri, photo?.blobId, photo?.type, model])
  const email = Object.values(card.emails ?? {})[0]?.address ?? displayName(card)
  return src ? (
    <img class="avatar photo" src={src} alt="" width={size} height={size} />
  ) : (
    <span
      class="avatar"
      style={{ '--h': hue(email), width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size / 2.6)}px` }}
      aria-hidden="true"
    >
      {initialsOf(card)}
    </span>
  )
}

export function ContactsScreen({ card }: { card: string | null }): JSX.Element {
  const ctx = useApp()
  const { contacts, model, navigate, screenKeys, compose, calendar } = ctx
  const status = useStore(contacts.store, (s) => s.status)
  const cards = useStore(contacts.store, (s) => s.cards)
  const search = useStore(contacts.store, (s) => s.search)
  const [editing, setEditing] = useState<'new' | 'edit' | null>(null)
  const mayCreate = useStore(contacts.store, (s) => s.books.some((b) => b.myRights?.mayWrite !== false))
  const [query, setQuery] = useState(search)
  const searchBox = useRef<HTMLInputElement>(null)
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    contacts.start().catch((err) => model.notify(errorText(err), true))
  }, [contacts, model])
  // "Edit" in a row's menu opens that card in the editor
  const editNext = useRef<string | null>(null)
  useEffect(() => {
    setEditing(editNext.current !== null && editNext.current === card ? 'edit' : null)
    editNext.current = null
  }, [card])
  const books = useStore(contacts.store, (s) => s.books)
  const mayWriteCard = (c: Card): boolean =>
    Object.keys(c.addressBookIds ?? {}).every((b) => books.find((x) => x.id === b)?.myRights?.mayWrite !== false)
  useLayoutEffect(() => {
    screenKeys.current = (command: Command): boolean => {
      if (editing !== null) return false
      if (command === 'newContact' && mayCreate) setEditing('new')
      else if (command === 'search') searchBox.current?.focus()
      else return false
      return true
    }
    return () => {
      screenKeys.current = null
    }
  }, [screenKeys, editing, mayCreate])

  const open = (id: string | null): void => navigate(formatRoute({ kind: 'contacts', card: id }))
  const cardMenu = (c: Card) =>
    contextMenu(displayName(c), () => {
      const hash = formatRoute({ kind: 'contacts', card: c.id })
      const email = Object.values(c.emails ?? {})[0]?.address
      const full = email ? formatAddress({ name: displayName(c), email }) : ''
      return [
        { label: 'Open', icon: 'contacts', run: () => open(c.id) },
        { label: 'Open in new tab', run: () => openInNewTab(hash) },
        {
          label: 'Copy link',
          run: () => copyText(new URL(hash, location.href).href, model.notify.bind(model), 'Link'),
        },
        '-',
        !!email && {
          label: 'Write to',
          icon: 'compose',
          run: () => compose({ ...emptyDraft(ctx.own.state.identities[0]), to: `${full}, ` }),
        },
        !!email &&
          calendar.available && {
            label: 'Invite to an event',
            icon: 'calendar',
            run: () => newEventFor(ctx, { participants: full }),
          },
        !!email && { label: 'Copy address', run: () => copyText(email, model.notify.bind(model), 'Address') },
        mayWriteCard(c) && '-',
        mayWriteCard(c) && {
          label: 'Edit',
          icon: 'drafts',
          run: () => {
            if (c.id === card) setEditing('edit')
            else {
              editNext.current = c.id
              open(c.id)
            }
          },
        },
        mayWriteCard(c) && {
          label: 'Delete…',
          icon: 'trash',
          danger: true,
          run: () => {
            if (!window.confirm(`Delete ${displayName(c)}?`)) return
            contacts.remove(c.id).then(
              () => c.id === card && open(null),
              (err) => model.notify(errorText(err), true),
            )
          },
        },
      ]
    })
  const onSearch = (q: string): void => {
    setQuery(q)
    clearTimeout(typing.current)
    typing.current = setTimeout(() => {
      contacts.show({ search: q }).catch((err) => model.notify(errorText(err), true))
    }, 200)
  }

  return (
    <>
      <div class="list-col contacts-list" data-status={status}>
        <div class="toolbar contacts-toolbar">
          <input
            ref={searchBox}
            type="search"
            class="contacts-search"
            aria-label="Search contacts"
            placeholder="Search contacts"
            value={query}
            onInput={(e) => onSearch(e.currentTarget.value)}
          />
          {mayCreate ? (
            <button type="button" class="primary" title="New contact (c)" onClick={() => setEditing('new')}>
              <Icon name="plus" /> New
            </button>
          ) : null}
        </div>
        <ul class="card-list" aria-label="Contacts">
          {cards.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                class={`card-row${c.id === card ? ' selected' : ''}`}
                aria-current={c.id === card ? 'true' : undefined}
                onClick={() => open(c.id)}
                onContextMenu={cardMenu(c)}
              >
                <Avatar card={c} />
                <span class="card-row-text">
                  <strong>{displayName(c)}</strong>
                  <span class="muted card-row-sub">{Object.values(c.emails ?? {})[0]?.address ?? ''}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {status === 'ready' && cards.length === 0 ? (
          <p class="muted empty">{search ? 'No contacts match.' : 'No contacts yet.'}</p>
        ) : null}
      </div>
      <div class="reader-col contact-pane">
        {editing === 'new' ? (
          <CardEditor
            initial={emptyCardForm(
              contacts.state.books.find((b) => b.id === contacts.state.bookId && b.myRights?.mayWrite !== false)?.id ??
                contacts.defaultBook()?.id ??
                '',
            )}
            onCancel={() => setEditing(null)}
            onSave={async (f) => {
              const id = await contacts.create(f)
              setEditing(null)
              open(id)
            }}
          />
        ) : card !== null ? (
          <CardPane
            key={card}
            id={card}
            editing={editing === 'edit'}
            onEdit={(on) => setEditing(on ? 'edit' : null)}
            onDeleted={() => open(null)}
          />
        ) : (
          <p class="muted empty">Choose a contact, or press c for a new one.</p>
        )}
      </div>
    </>
  )
}

function CardPane({
  id,
  editing,
  onEdit,
  onDeleted,
}: {
  id: string
  editing: boolean
  onEdit: (on: boolean) => void
  onDeleted: () => void
}): JSX.Element {
  const { contacts, model, compose } = useApp()
  const identities = useStore(model.store, (s) => s.identities)
  const listed = useStore(contacts.store, (s) => s.cards.find((c) => c.id === id))
  const [card, setCard] = useState<Card | null>(null)
  const [missing, setMissing] = useState(false)
  // reload when the list says the card changed (an edit here, or a push)
  useEffect(() => {
    contacts.card(id).then(setCard, () => setMissing(true))
  }, [contacts, id, listed])
  const books = useStore(contacts.store, (s) => s.books)
  if (missing) return <p class="muted empty">This contact no longer exists.</p>
  if (card === null) return <p class="muted empty">Loading…</p>
  // a shared address book: only what the owner allows (RFC 9610 §2 mayWrite)
  const writable = Object.keys(card.addressBookIds ?? {}).every(
    (b) => books.find((x) => x.id === b)?.myRights?.mayWrite !== false,
  )
  if (editing)
    return (
      <CardEditor
        initial={cardForm(card)}
        onCancel={() => onEdit(false)}
        onSave={async (f) => {
          await contacts.save(id, f)
          setCard(await contacts.card(id))
          onEdit(false)
        }}
      />
    )
  const f = cardForm(card)
  const name = displayName(card)
  return (
    <article class="contact-card" aria-label={name}>
      <header class="contact-head">
        <Avatar card={card} size={72} />
        <div>
          <h2>{name}</h2>
          {f.organization ? <div class="muted">{f.organization}</div> : null}
        </div>
      </header>
      {writable ? (
        <div class="contact-actions">
          <button type="button" onClick={() => onEdit(true)}>
            Edit
          </button>
          <button
            type="button"
            class="danger"
            onClick={() => {
              if (!window.confirm(`Delete ${name}?`)) return
              contacts.remove(id).then(onDeleted, (err) => model.notify(errorText(err), true))
            }}
          >
            Delete
          </button>
        </div>
      ) : null}
      <dl class="contact-fields">
        {f.emails.map((e) => (
          <div key={`e${e.value}`}>
            <dt>{LABELS[e.label]} email</dt>
            <dd>
              <button
                type="button"
                class="link"
                title={`Write to ${e.value}`}
                onClick={() =>
                  compose({ ...emptyDraft(identities[0]), to: `${formatAddress({ name, email: e.value })}, ` })
                }
              >
                {e.value}
              </button>
            </dd>
          </div>
        ))}
        {f.phones.map((p) => (
          <div key={`p${p.value}`}>
            <dt>{LABELS[p.label]} phone</dt>
            <dd>
              <a href={`tel:${p.value.replace(/[^\d+]/g, '')}`}>{p.value}</a>
            </dd>
          </div>
        ))}
        {f.addresses.map((a, i) => (
          <div key={`a${i}`}>
            <dt>Address</dt>
            <dd class="address">
              {[a.street, [a.postcode, a.locality].filter(Boolean).join(' '), a.region, a.country]
                .filter(Boolean)
                .join('\n')}
            </dd>
          </div>
        ))}
        {f.note ? (
          <div>
            <dt>Notes</dt>
            <dd class="note">{f.note}</dd>
          </div>
        ) : null}
      </dl>
    </article>
  )
}

function CardEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: CardForm
  onSave: (f: CardForm) => Promise<void>
  onCancel: () => void
}): JSX.Element {
  const { contacts } = useApp()
  // read-only books (a shared one, the company directory) take no cards
  const books = useStore(contacts.store, (s) => s.books).filter((b) => b.myRights?.mayWrite !== false)
  const [f, setF] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )
  const set = (p: Partial<CardForm>): void => setF((x) => ({ ...x, ...p }))
  type ListKey = 'emails' | 'phones'
  const setItem = (key: ListKey, i: number, p: Partial<CardForm[ListKey][number]>): void =>
    setF((x) => ({ ...x, [key]: x[key].map((v, j) => (j === i ? { ...v, ...p } : v)) }))
  const setAddress = (i: number, p: Partial<AddressForm>): void =>
    setF((x) => ({ ...x, addresses: x.addresses.map((v, j) => (j === i ? { ...v, ...p } : v)) }))

  const save = async (): Promise<void> => {
    const errors = cardErrors(f)
    if (errors.length) return setError(errors.join('. '))
    setBusy(true)
    setError('')
    try {
      await onSave(f)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }
  const upload = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return
    try {
      const photo = await contacts.uploadPhoto(file)
      set({ photo })
      setPreview(URL.createObjectURL(file))
    } catch (err) {
      setError(errorText(err))
    }
  }

  return (
    <form
      class="card-editor event-form"
      aria-label="Edit contact"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <div class="row2">
        <label>
          First name
          <input ref={first} value={f.given} onInput={(e) => set({ given: e.currentTarget.value })} />
        </label>
        <label>
          Last name
          <input value={f.surname} onInput={(e) => set({ surname: e.currentTarget.value })} />
        </label>
      </div>
      <label>
        Organisation
        <input value={f.organization} onInput={(e) => set({ organization: e.currentTarget.value })} />
      </label>
      {books.length > 1 ? (
        <label>
          Address book
          <select value={f.bookId} onChange={(e) => set({ bookId: e.currentTarget.value })}>
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <fieldset>
        <legend>Photo</legend>
        <div class="photo-row">
          {preview ? <img class="avatar photo" src={preview} alt="" width={48} height={48} /> : null}
          <label class="file-pick">
            <span class="link">{f.photo === null ? 'Add a photo' : 'Choose a photo'}</span>
            <input
              type="file"
              accept="image/*"
              aria-label="Photo"
              onChange={(e) => upload(e.currentTarget.files?.[0])}
            />
          </label>
          <button
            type="button"
            class="link"
            onClick={() => {
              set({ photo: null })
              setPreview(null)
            }}
          >
            Remove photo
          </button>
        </div>
      </fieldset>
      {(['emails', 'phones'] as const).map((key) => (
        <fieldset key={key}>
          <legend>{key === 'emails' ? 'Email' : 'Phone'}</legend>
          {f[key].map((item, i) => (
            <div key={i} class="alert-row">
              <input
                type="text"
                inputMode={key === 'emails' ? 'email' : 'tel'}
                aria-label={`${key === 'emails' ? 'Email' : 'Phone'} ${i + 1}`}
                value={item.value}
                onInput={(e) => setItem(key, i, { value: e.currentTarget.value })}
              />
              <select
                aria-label={`${key === 'emails' ? 'Email' : 'Phone'} ${i + 1} type`}
                value={item.label}
                onChange={(e) => setItem(key, i, { label: e.currentTarget.value })}
              >
                {(key === 'emails' ? ['', 'work', 'private'] : ['', 'mobile', 'work', 'private']).map((l) => (
                  <option key={l} value={l}>
                    {LABELS[l]}
                  </option>
                ))}
              </select>
              <button type="button" class="link" onClick={() => set({ [key]: f[key].filter((_, j) => j !== i) })}>
                Remove
              </button>
            </div>
          ))}
          <button type="button" class="link" onClick={() => set({ [key]: [...f[key], { value: '', label: '' }] })}>
            {key === 'emails' ? 'Add email' : 'Add phone'}
          </button>
        </fieldset>
      ))}
      <fieldset>
        <legend>Address</legend>
        {f.addresses.map((a, i) => (
          <div key={i} class="address-form">
            <input
              aria-label={`Street ${i + 1}`}
              placeholder="Street"
              value={a.street}
              onInput={(e) => setAddress(i, { street: e.currentTarget.value })}
            />
            <div class="row2">
              <input
                aria-label={`City ${i + 1}`}
                placeholder="City"
                value={a.locality}
                onInput={(e) => setAddress(i, { locality: e.currentTarget.value })}
              />
              <input
                aria-label={`Region ${i + 1}`}
                placeholder="Region"
                value={a.region}
                onInput={(e) => setAddress(i, { region: e.currentTarget.value })}
              />
            </div>
            <div class="row2">
              <input
                aria-label={`Postcode ${i + 1}`}
                placeholder="Postcode"
                value={a.postcode}
                onInput={(e) => setAddress(i, { postcode: e.currentTarget.value })}
              />
              <input
                aria-label={`Country ${i + 1}`}
                placeholder="Country"
                value={a.country}
                onInput={(e) => setAddress(i, { country: e.currentTarget.value })}
              />
            </div>
            <button
              type="button"
              class="link"
              onClick={() => set({ addresses: f.addresses.filter((_, j) => j !== i) })}
            >
              Remove address
            </button>
          </div>
        ))}
        <button type="button" class="link" onClick={() => set({ addresses: [...f.addresses, EMPTY_ADDRESS] })}>
          Add address
        </button>
      </fieldset>
      <label>
        Notes
        <textarea rows={3} value={f.note} onInput={(e) => set({ note: e.currentTarget.value })} />
      </label>
      {error ? (
        <p class="error" role="alert">
          {error}
        </p>
      ) : null}
      <div class="form-foot">
        <button type="submit" class="primary" disabled={busy}>
          Save
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** Sidebar on the contacts screen: every contact, or one address book; new, rename and delete books. */
export function AddressBookList(): JSX.Element {
  const { contacts, model } = useApp()
  const books = useStore(contacts.store, (s) => s.books)
  const current = useStore(contacts.store, (s) => s.bookId)
  const report = (p: Promise<unknown>): void => {
    p.catch((err) => model.notify(errorText(err), true))
  }
  const rename = (b: AddressBook): void => {
    const name = window.prompt('Address book name', b.name)?.trim()
    if (name && name !== b.name) report(contacts.renameBook(b.id, name))
  }
  const remove = (b: AddressBook): void => {
    if (window.confirm(`Delete the address book "${b.name}" and its contacts?`)) report(contacts.destroyBook(b.id))
  }
  const menu = (b: AddressBook) =>
    contextMenu(b.name, () => [
      { label: 'Show', icon: 'folder', run: () => report(contacts.show({ bookId: b.id })) },
      b.myRights?.mayDelete !== false && '-',
      b.myRights?.mayDelete !== false && { label: 'Rename…', icon: 'drafts', run: () => rename(b) },
      b.myRights?.mayShare && {
        label: 'Share…',
        icon: 'share',
        run: () => openShare({ kind: 'addressbook', accountId: contacts.client.accountId, id: b.id, name: b.name }),
      },
      b.myRights?.mayDelete !== false &&
        !b.isDefault && { label: 'Delete…', icon: 'trash', danger: true, run: () => remove(b) },
    ])
  return (
    <div class="calendar-list">
      <h3 class="side-head">Address books</h3>
      <ul class="folders">
        <li class={`folder${current === null ? ' current' : ''}`}>
          <button
            type="button"
            class="folder-link"
            aria-current={current === null ? 'page' : undefined}
            onClick={() => report(contacts.show({ bookId: null }))}
          >
            <Icon name="contacts" /> <span class="name">All contacts</span>
          </button>
        </li>
        {books.map((b) => (
          <li
            key={b.id}
            class={`folder${current === b.id ? ' current' : ''}`}
            data-book={b.name}
            onContextMenu={menu(b)}
          >
            <button
              type="button"
              class="folder-link"
              aria-current={current === b.id ? 'page' : undefined}
              onClick={() => report(contacts.show({ bookId: b.id }))}
            >
              <Icon name="folder" /> <span class="name">{b.name}</span>
            </button>
            {b.myRights?.mayShare ? (
              <ShareButton
                target={{ kind: 'addressbook', accountId: contacts.client.accountId, id: b.id, name: b.name }}
              />
            ) : null}
            {b.myRights?.mayDelete === false ? null : (
              <>
                <button
                  type="button"
                  class="icon-btn folder-delete"
                  title={`Rename ${b.name}`}
                  onClick={() => rename(b)}
                >
                  <Icon name="drafts" label={`Rename ${b.name}`} />
                </button>
                {b.isDefault ? null : (
                  <button
                    type="button"
                    class="icon-btn folder-delete"
                    title={`Delete ${b.name}`}
                    onClick={() => remove(b)}
                  >
                    <Icon name="close" label={`Delete ${b.name}`} />
                  </button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      <button
        type="button"
        class="link new-folder"
        onClick={() => {
          const name = window.prompt('New address book name')?.trim()
          if (name) report(contacts.createBook(name))
        }}
      >
        <Icon name="plus" /> New address book
      </button>
    </div>
  )
}
