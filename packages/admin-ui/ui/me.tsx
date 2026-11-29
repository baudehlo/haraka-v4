import type { JSX } from 'preact'
import { useState } from 'preact/hooks'
import type { TotpEnrolment } from '../src/auth.ts'
import { qrPath } from '../src/qr.ts'
import { passwordProblem, totpCode } from '../src/validate.ts'
import { AppPasswords } from './accounts.tsx'
import { formValues, useAction, useApp, useLoad } from './hooks.ts'
import { Badge, Card, CopyButton, ErrorText, Page } from './widgets.tsx'

export function Me(): JSX.Element {
  const { session } = useApp()
  const me = session.store.get().principal
  return (
    <Page title="My account">
      {me ? (
        <dl class="fields">
          <dt>Username</dt>
          <dd>{me.name}</dd>
          <dt>Addresses</dt>
          <dd>{me.emails.join(', ')}</dd>
          {me.roles?.length ? (
            <>
              <dt>Roles</dt>
              <dd>{me.roles.join(', ')}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
      <ChangePassword />
      <TwoStep />
      <AppPasswords
        list={() => session.me.credentials()}
        create={(label, scopes) => session.me.createAppPassword({ label, scopes })}
        revoke={(id) => session.me.revoke(id)}
      />
    </Page>
  )
}

function ChangePassword(): JSX.Element {
  const { session, notify } = useApp()
  const action = useAction()
  const [problem, setProblem] = useState<string | null>(null)
  const submit = (e: Event) => {
    const form = e.currentTarget as HTMLFormElement
    const f = formValues(e)
    const p = passwordProblem(f.new ?? '', f.confirm ?? '')
    setProblem(p)
    if (p) return
    void action.run(async () => {
      await session.auth.changePassword(f.current ?? '', f.new ?? '')
      form.reset()
      notify('Password changed. Other sessions of this account were signed out.')
    })
  }
  return (
    <Card title="Change password">
      <form class="form" onSubmit={submit}>
        <label>
          Current password
          <input name="current" type="password" autocomplete="current-password" required />
        </label>
        <label>
          New password
          <input name="new" type="password" autocomplete="new-password" required />
        </label>
        <label>
          Repeat new password
          <input name="confirm" type="password" autocomplete="new-password" required />
        </label>
        <ErrorText error={problem ?? action.error} />
        <button type="submit" disabled={action.busy}>
          Change password
        </button>
      </form>
    </Card>
  )
}

function TwoStep(): JSX.Element {
  const { session, notify } = useApp()
  const creds = useLoad(() => session.me.credentials(), [])
  const action = useAction()
  const [enrolment, setEnrolment] = useState<TotpEnrolment | null>(null)
  const enrolled = (creds.data ?? []).some((c) => c.kind === 'totp')
  const code = (e: Event): string | null => {
    const c = totpCode(formValues(e).code ?? '')
    if (c === null) void action.run(() => Promise.reject(new Error('Enter the six digits your app shows.')))
    return c
  }
  const confirm = (e: Event) => {
    const c = code(e)
    if (c === null) return
    void action.run(async () => {
      await session.auth.totpConfirm(c)
      setEnrolment(null)
      notify('Two-step sign-in is on')
      creds.reload()
    })
  }
  const disable = (e: Event) => {
    const form = e.currentTarget as HTMLFormElement
    const c = code(e)
    if (c === null) return
    void action.run(async () => {
      await session.auth.totpDisable(c)
      form.reset()
      notify('Two-step sign-in is off')
      creds.reload()
    })
  }
  return (
    <Card title="Two-step sign-in">
      <p>
        Status: {enrolled ? <Badge kind="ok">on</Badge> : <Badge kind="muted">off</Badge>}{' '}
        <span class="muted">
          With it on, sign-in asks for a code from an authenticator app, and mail clients need app passwords.
        </span>
      </p>
      <ErrorText error={creds.error ?? action.error} />
      {enrolled ? (
        <form class="inline" onSubmit={disable}>
          <label>
            Code to turn it off
            <input name="code" inputMode="numeric" autocomplete="one-time-code" maxLength={7} required />
          </label>
          <button type="submit" class="danger" disabled={action.busy}>
            Turn off
          </button>
        </form>
      ) : enrolment ? (
        <div class="enrol">
          <QrCode text={enrolment.uri} label="QR code for your authenticator app" />
          <div>
            <p>Scan the code with an authenticator app, or type this key:</p>
            <p>
              <code class="mono" data-totp-secret>
                {enrolment.secret}
              </code>{' '}
              <CopyButton text={enrolment.secret} label="authenticator key" />
            </p>
            <form class="inline" onSubmit={confirm}>
              <label>
                Code from the app
                <input name="code" inputMode="numeric" autocomplete="one-time-code" maxLength={7} required autofocus />
              </label>
              <button type="submit" class="primary" disabled={action.busy}>
                Turn on
              </button>
              <button type="button" onClick={() => setEnrolment(null)}>
                Cancel
              </button>
            </form>
          </div>
        </div>
      ) : (
        <button type="button" disabled={action.busy} onClick={() => action.run(async () => setEnrolment(await session.auth.totpSetup()))}>
          Set up two-step sign-in
        </button>
      )}
    </Card>
  )
}

/** Rendered locally from the `otpauth://` URI (src/qr.ts); the secret never leaves the page. */
function QrCode({ text, label }: { text: string; label: string }): JSX.Element {
  const qr = qrPath(text)
  return (
    <svg class="qr" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={label} shape-rendering="crispEdges">
      <rect width={qr.size} height={qr.size} fill="#fff" />
      <path d={qr.d} fill="#000" />
    </svg>
  )
}
