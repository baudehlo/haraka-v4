import { timingSafeEqual } from 'node:crypto'
import type { AccountId, Cancellable } from '@haraka/core'
import type { DirectoryBackend, Principal } from '@haraka/auth'
import type { JmapPrincipal } from './protocol.ts'

/** The HTTP peer (haraka's `HttpClient`): auto-ban counts by `ip`; passwords need `secure`. */
export interface JmapClient {
  readonly ip: string
  readonly secure: boolean
}

/** Who a request runs as, or null for no or bad credentials (the caller answers 401). */
export type Authenticator = (
  request: Request,
  signal?: Cancellable,
  client?: JmapClient,
) => Promise<JmapPrincipal | null>

function credentials(request: Request): { scheme: string; value: string } | null {
  const header = request.headers.get('authorization')
  if (!header) return null
  const at = header.indexOf(' ')
  if (at < 0) return null
  return { scheme: header.slice(0, at).toLowerCase(), value: header.slice(at + 1).trim() }
}

const sameString = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Bearer tokens from a fixed map: tests, and service tokens until s-auth's request verifier is wired in. */
export function tokenAuthenticator(tokens: ReadonlyMap<string, JmapPrincipal>): Authenticator {
  return async (request) => {
    const c = credentials(request)
    if (c?.scheme !== 'bearer') return null
    for (const [token, principal] of tokens) if (sameString(token, c.value)) return principal
    return null
  }
}

export function principalFromDirectory(p: Principal): JmapPrincipal | null {
  if (p.disabled || p.account === null) return null
  return {
    username: p.name,
    accountId: p.account as AccountId,
    principalId: p.id,
    name: p.displayName ?? p.name,
    emails: p.emails,
    ...(p.quota ? { quota: { storage: p.quota.storage, messages: p.quota.messages } } : {}),
  }
}

/**
 * HTTP Basic (RFC 7617) against the directory's passwords and app passwords, and Bearer tokens through the
 * directory's `verifyToken` (OAUTHBEARER tokens).
 */
export function directoryAuthenticator(directory: DirectoryBackend): Authenticator {
  return async (request, signal) => {
    const c = credentials(request)
    if (c?.scheme === 'basic') {
      const decoded = Buffer.from(c.value, 'base64').toString('utf8')
      const colon = decoded.indexOf(':')
      if (colon < 0) return null
      const principal = await directory.lookup(decoded.slice(0, colon), signal)
      if (!principal) return null
      const { ok } = await directory.verifyPassword(principal.id, decoded.slice(colon + 1), signal)
      return ok ? principalFromDirectory(principal) : null
    }
    if (c?.scheme === 'bearer' && directory.verifyToken) {
      const id = await directory.verifyToken(c.value, 'oauthbearer', signal)
      const principal = id === null ? null : await directory.principal(id, signal)
      return principal ? principalFromDirectory(principal) : null
    }
    return null
  }
}

/** Tries each authenticator in turn. */
export function anyOf(...authenticators: readonly Authenticator[]): Authenticator {
  return async (request, signal, client) => {
    for (const a of authenticators) {
      const p = await a(request, signal, client)
      if (p) return p
    }
    return null
  }
}
