import type { FetchLike } from './jmap/client.ts'

/**
 * The sign-in endpoints the webmail uses (s-auth's `/auth`; docs/webmail/DECISIONS.md D5):
 * `POST login {username, password}` sets an HttpOnly, SameSite=Strict session cookie and returns a CSRF token;
 * `GET session` returns the same for a live cookie, 401 otherwise; `POST logout` ends the session.
 * The token stays in memory and goes out as `X-CSRF-Token` on every POST; nothing is written to storage.
 */
export interface AuthSession {
  readonly username: string
  readonly csrfToken: string
}

export class AuthError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'AuthError'
    this.status = status
  }
}

export class AuthClient {
  readonly #base: string
  readonly #fetch: FetchLike
  #session: AuthSession | null = null

  constructor(authUrl: string, fetchImpl?: FetchLike) {
    this.#base = authUrl.replace(/\/+$/, '')
    this.#fetch = fetchImpl ?? ((input, init) => fetch(input, init))
  }

  get current(): AuthSession | null {
    return this.#session
  }

  /** Headers for JMAP requests. */
  headers = (): Record<string, string> => (this.#session === null ? {} : { 'x-csrf-token': this.#session.csrfToken })

  /** The live session, or null when signed out. */
  async session(): Promise<AuthSession | null> {
    const res = await this.#fetch(`${this.#base}/session`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    })
    if (res.status === 401) {
      this.#session = null
      return null
    }
    if (!res.ok) throw new AuthError(`The sign-in service answered ${res.status}`, res.status)
    this.#session = (await res.json()) as AuthSession
    return this.#session
  }

  async login(username: string, password: string): Promise<AuthSession> {
    const res = await this.#fetch(`${this.#base}/login`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    if (res.status === 401 || res.status === 403) throw new AuthError('Wrong username or password', res.status)
    if (res.status === 429) throw new AuthError('Too many attempts; try again later', res.status)
    if (!res.ok) throw new AuthError(`Sign-in failed (${res.status})`, res.status)
    this.#session = (await res.json()) as AuthSession
    return this.#session
  }

  async logout(): Promise<void> {
    const headers = { 'content-type': 'application/json', ...this.headers() }
    this.#session = null
    await this.#fetch(`${this.#base}/logout`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: '{}',
    }).catch(() => {})
  }
}
