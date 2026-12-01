import type { Cancellable, Logger, PrincipalId } from '@haraka/core'
import { createServiceRef } from '@haraka/core'
import type { DirectoryBackend } from './directory.ts'
import type { SessionStore } from './web/sessions.ts'

/**
 * Why a principal's credentials changed. Every kind but `app-password` starts a new credential generation, which ends
 * the principal's web sessions (except the one that made the change), OAuth grants and protocol logins made with the
 * password or a token; app passwords are separate credentials and stay. `app-password` ends what that one app
 * password opened; `sign-out-everywhere` also revokes every app password.
 */
export type CredentialChange =
  /** Set by the user, an admin or the CLI. */
  | 'password'
  /** TOTP enrolled or removed, a passkey removed. */
  | 'second-factor'
  /** One app password revoked. */
  | 'app-password'
  | 'disabled'
  | 'deleted'
  | 'sign-out-everywhere'

/** In-process notice of `Credentials.changed`, so open channels re-check at once instead of at their next interval. */
export interface CredentialEvents {
  subscribe(listener: (principal: PrincipalId) => void): () => void
}

export const credentialEventsRef = createServiceRef<CredentialEvents>('auth.credentials')

export interface CredentialsOptions {
  readonly sessions: SessionStore
  readonly directory: DirectoryBackend
  readonly log: Logger
}

/**
 * The one path every credential change takes (password set or reset, second factor changed, app password revoked,
 * account disabled or deleted, sign out everywhere), so no path forgets to end what the old credentials opened.
 */
export class Credentials implements CredentialEvents {
  readonly #sessions: SessionStore
  readonly #directory: DirectoryBackend
  readonly #log: Logger
  readonly #listeners = new Set<(principal: PrincipalId) => void>()

  constructor(options: CredentialsOptions) {
    this.#sessions = options.sessions
    this.#directory = options.directory
    this.#log = options.log
  }

  /** Call after the change is stored. `keep` is the session token of the request that made it. */
  async changed(
    principal: PrincipalId,
    change: CredentialChange,
    options: { readonly keep?: string | null; readonly signal?: Cancellable } = {},
  ): Promise<void> {
    const { keep = null, signal } = options
    if (change === 'sign-out-everywhere') {
      const admin = this.#directory.admin
      for (const c of (await this.#directory.credentials?.(principal, signal)) ?? [])
        if (c.kind === 'app-password') await admin?.revokeCredential(principal, c.id, signal)
    }
    if (change !== 'app-password')
      await this.#sessions.revokeAll(principal, change === 'sign-out-everywhere' ? null : keep, signal)
    this.#log.notice(`credentials changed principal=${principal} change=${change}`)
    for (const listener of this.#listeners) listener(principal)
  }

  subscribe(listener: (principal: PrincipalId) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
}
