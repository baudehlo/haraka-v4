import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { formatAddresses, parseAddresses } from '../src/compose.ts'
import { CAPABILITY, type Identity, type VacationResponse } from '../src/jmap/types.ts'
import { errorText } from '../src/state/mail.ts'
import {
  fromUtcDate,
  getVacation,
  setVacation,
  supportsVacation,
  toUtcDate,
  updateIdentity,
} from '../src/state/settings.ts'
import { SHORTCUTS } from '../src/keys.ts'
import { useApp, useStore } from './hooks.ts'
import { getTheme, setTheme, type Theme } from './theme.ts'

const TABS = [
  ['identities', 'Identities & signatures'],
  ['vacation', 'Vacation response'],
  ['appearance', 'Appearance'],
  ['filters', 'Filters'],
  ['shortcuts', 'Keyboard shortcuts'],
] as const

export function Settings({ tab }: { tab: string }): JSX.Element {
  const { navigate } = useApp()
  const current = TABS.find(([t]) => t === tab)?.[0] ?? 'identities'
  return (
    <section class="settings" aria-label="Settings">
      <nav class="settings-tabs">
        {TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            class={t === current ? 'current' : ''}
            onClick={() => navigate(`#/settings/${t}`)}
          >
            {label}
          </button>
        ))}
        <button type="button" class="link" onClick={() => navigate('#/')}>
          ← Back to mail
        </button>
      </nav>
      <div class="settings-body">
        {current === 'identities' ? <Identities /> : null}
        {current === 'vacation' ? <Vacation /> : null}
        {current === 'appearance' ? <Appearance /> : null}
        {current === 'filters' ? <Filters /> : null}
        {current === 'shortcuts' ? (
          <table class="shortcuts">
            <tbody>
              {SHORTCUTS.map(([k, , l]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{l}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </section>
  )
}

function Identities(): JSX.Element {
  const { model } = useApp()
  const identities = useStore(model.store, (s) => s.identities)
  return (
    <div>
      <h2>Identities & signatures</h2>
      {identities.map((i) => (
        <IdentityForm key={i.id} identity={i} />
      ))}
    </div>
  )
}

function IdentityForm({ identity }: { identity: Identity }): JSX.Element {
  const { model } = useApp()
  const [status, setStatus] = useState('')
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault()
    const f = new FormData(e.currentTarget as HTMLFormElement)
    setStatus('Saving…')
    try {
      await updateIdentity(model.client, identity.id, {
        name: String(f.get('name') ?? ''),
        textSignature: String(f.get('signature') ?? ''),
        replyTo: String(f.get('replyTo') ?? '').trim() ? parseAddresses(String(f.get('replyTo'))) : null,
      })
      await model.loadIdentities()
      setStatus('Saved')
    } catch (err) {
      setStatus(errorText(err))
    }
  }
  return (
    <form class="card" onSubmit={submit} aria-label={`Identity ${identity.email}`}>
      <h3>{identity.email}</h3>
      <label>
        Name
        <input name="name" defaultValue={identity.name} />
      </label>
      <label>
        Reply-To
        <input name="replyTo" defaultValue={formatAddresses(identity.replyTo)} placeholder="optional" />
      </label>
      <label>
        Signature
        <textarea name="signature" rows={4} defaultValue={identity.textSignature} />
      </label>
      <div class="form-foot">
        <button type="submit" class="primary">
          Save
        </button>
        <span class="muted" aria-live="polite">
          {status}
        </span>
      </div>
    </form>
  )
}

function Vacation(): JSX.Element {
  const { model } = useApp()
  const [v, setV] = useState<VacationResponse | null>(null)
  const [status, setStatus] = useState('')
  const supported = supportsVacation(model.client)
  useEffect(() => {
    if (supported) getVacation(model.client).then(setV, (err) => setStatus(errorText(err)))
  }, [model, supported])
  if (!supported) return <p>This server does not offer a vacation response.</p>
  if (v === null) return <p>{status || 'Loading…'}</p>
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault()
    const f = new FormData(e.currentTarget as HTMLFormElement)
    const patch = {
      isEnabled: f.get('enabled') === 'on',
      fromDate: toUtcDate(String(f.get('from') ?? '')),
      toDate: toUtcDate(String(f.get('to') ?? '')),
      subject: String(f.get('subject') ?? '') || null,
      textBody: String(f.get('body') ?? '') || null,
    }
    setStatus('Saving…')
    try {
      await setVacation(model.client, patch)
      setV({ ...v, ...patch })
      setStatus('Saved')
    } catch (err) {
      setStatus(errorText(err))
    }
  }
  return (
    <form class="card" onSubmit={submit} aria-label="Vacation response">
      <h2>Vacation response</h2>
      <label class="check">
        <input type="checkbox" name="enabled" defaultChecked={v.isEnabled} /> Send an automatic reply
      </label>
      <div class="row2">
        <label>
          From
          <input type="datetime-local" name="from" defaultValue={fromUtcDate(v.fromDate)} />
        </label>
        <label>
          Until
          <input type="datetime-local" name="to" defaultValue={fromUtcDate(v.toDate)} />
        </label>
      </div>
      <label>
        Subject
        <input name="subject" defaultValue={v.subject ?? ''} placeholder="Out of office" />
      </label>
      <label>
        Message
        <textarea name="body" rows={6} defaultValue={v.textBody ?? ''} />
      </label>
      <div class="form-foot">
        <button type="submit" class="primary">
          Save
        </button>
        <span class="muted" aria-live="polite">
          {status}
        </span>
      </div>
    </form>
  )
}

function Appearance(): JSX.Element {
  const [theme, set] = useState<Theme>(getTheme())
  return (
    <div class="card">
      <h2>Appearance</h2>
      {(['system', 'light', 'dark'] as const).map((t) => (
        <label key={t} class="check">
          <input
            type="radio"
            name="theme"
            value={t}
            checked={theme === t}
            onChange={() => {
              setTheme(t)
              set(t)
            }}
          />{' '}
          {t === 'system' ? 'Match the system' : t === 'light' ? 'Light' : 'Dark'}
        </label>
      ))}
    </div>
  )
}

function Filters(): JSX.Element {
  const { model } = useApp()
  return (
    <div class="card">
      <h2>Filters</h2>
      <p>
        {model.client.hasCapability(CAPABILITY.sieve)
          ? 'Filter editing over JMAP Sieve is not built yet.'
          : 'Filters need JMAP Sieve (RFC 9661), which this server does not offer yet.'}
      </p>
    </div>
  )
}
