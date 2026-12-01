import { createHash, randomBytes } from 'node:crypto'
import type { AuthIdentity, Cancellable, KeyValueStore, PrincipalId } from '@haraka/core'
import type { TokenVerifier } from '../directory.ts'

export interface WebSession {
  readonly principal: PrincipalId
  readonly username: string
  readonly credential: AuthIdentity['credential']
  readonly mechanism: string
  /** `cookie` sessions need the CSRF token on unsafe requests; `bearer` ones never set a cookie. */
  readonly kind: 'cookie' | 'bearer'
  readonly csrf: string
  readonly createdAt: number
  readonly seenAt: number
  /** The principal's session generation when this was created; a bump revokes every older session. */
  readonly generation: number
}

export interface SessionStoreOptions {
  readonly kv: KeyValueStore
  /** Revoked after this long without a request. */
  readonly idleMs: number
  /** Revoked this long after login, used or not. */
  readonly absoluteMs: number
  readonly now?: () => number
}

const tokenKey = (token: string) => `auth:session:${createHash('sha256').update(token).digest('hex')}`
const generationKey = (principal: PrincipalId) => `auth:generation:${principal}`
const TOKEN = /^hks_[A-Za-z0-9_-]{43}$/

/**
 * Opaque web session tokens in the KV service (Redis on a cluster). The KV holds only a hash of the token, so a KV
 * dump does not log anyone in. Sliding idle expiry with an absolute cap; `revokeAll` bumps a per-principal generation.
 */
export class SessionStore {
  readonly #kv: KeyValueStore
  readonly #idleMs: number
  readonly #absoluteMs: number
  readonly #now: () => number

  constructor(options: SessionStoreOptions) {
    this.#kv = options.kv
    this.#idleMs = options.idleMs
    this.#absoluteMs = options.absoluteMs
    this.#now = options.now ?? Date.now
  }

  async #generation(principal: PrincipalId, signal?: Cancellable): Promise<number> {
    return Number((await this.#kv.get(generationKey(principal), signal)) ?? 0)
  }

  async create(
    identity: Pick<AuthIdentity, 'principal' | 'username' | 'credential' | 'mechanism'>,
    kind: WebSession['kind'],
    signal?: Cancellable,
  ): Promise<{ token: string; session: WebSession }> {
    const token = `hks_${randomBytes(32).toString('base64url')}`
    const now = this.#now()
    const session: WebSession = {
      principal: identity.principal,
      username: identity.username,
      credential: identity.credential,
      mechanism: identity.mechanism,
      kind,
      csrf: randomBytes(24).toString('base64url'),
      createdAt: now,
      seenAt: now,
      generation: await this.#generation(identity.principal, signal),
    }
    await this.#kv.set(tokenKey(token), JSON.stringify(session), this.#ttlSeconds(session, now), signal)
    return { token, session }
  }

  #ttlSeconds(session: WebSession, now: number): number {
    const end = Math.min(now + this.#idleMs, session.createdAt + this.#absoluteMs)
    return Math.max(1, Math.ceil((end - now) / 1000))
  }

  async get(token: string, signal?: Cancellable): Promise<WebSession | null> {
    if (!TOKEN.test(token)) return null
    const raw = await this.#kv.get(tokenKey(token), signal)
    if (!raw) return null
    const session = JSON.parse(raw) as WebSession
    const now = this.#now()
    if (now - session.seenAt > this.#idleMs || now - session.createdAt > this.#absoluteMs) return null
    if (session.generation < (await this.#generation(session.principal, signal))) return null
    // Refresh the idle timer at most every tenth of it: one KV write per few requests, not per request.
    if (now - session.seenAt > this.#idleMs / 10) {
      const next = { ...session, seenAt: now }
      await this.#kv.set(tokenKey(token), JSON.stringify(next), this.#ttlSeconds(next, now), signal)
      return next
    }
    return session
  }

  async revoke(token: string, signal?: Cancellable): Promise<boolean> {
    return TOKEN.test(token) ? this.#kv.delete(tokenKey(token), signal) : false
  }

  /** Logs the principal out everywhere: password change, disable, delete. */
  async revokeAll(principal: PrincipalId, signal?: Cancellable): Promise<void> {
    // set, not incr: incr keeps the first TTL, and a generation that expires early would revive older sessions.
    const next = (await this.#generation(principal, signal)) + 1
    await this.#kv.set(generationKey(principal), String(next), Math.ceil(this.#absoluteMs / 1000), signal)
  }

  /** Session tokens as bearer tokens for OAUTHBEARER/XOAUTH2 (a webmail's own token on IMAP, for example). */
  verifier(): TokenVerifier {
    return {
      name: 'web-session',
      verify: async (token, signal) => {
        const session = await this.get(token, signal)
        // an app password's token would escape the app password's protocol scopes
        return session && session.credential !== 'app-password' ? { principal: session.principal } : null
      },
    }
  }
}
