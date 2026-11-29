import type { JSX } from 'preact'
import { useState } from 'preact/hooks'
import type { AuthClient } from '../src/auth.ts'

export function Login({ auth, title, onDone }: { auth: AuthClient; title: string; onDone: () => void }): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault()
    const form = new FormData(e.currentTarget as HTMLFormElement)
    setBusy(true)
    setError(null)
    try {
      await auth.login(String(form.get('username') ?? '').trim(), String(form.get('password') ?? ''))
      onDone()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main class="login">
      <form class="login-card" onSubmit={submit}>
        <h1>{title}</h1>
        <label>
          Email address
          <input name="username" type="email" autocomplete="username" required autofocus />
        </label>
        <label>
          Password
          <input name="password" type="password" autocomplete="current-password" required />
        </label>
        {error ? (
          <p class="error" role="alert">
            {error}
          </p>
        ) : null}
        <button class="primary" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}
