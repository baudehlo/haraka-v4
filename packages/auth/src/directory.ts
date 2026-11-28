import type { AccountId, Cancellable, DomainName, PrincipalId, TenantId } from '@haraka/core'

export type PrincipalKind = 'individual' | 'group' | 'list' | 'shared' | 'resource' | 'domain' | 'tenant'

export interface Principal {
  readonly id: PrincipalId
  readonly kind: PrincipalKind
  readonly name: string
  readonly tenant: TenantId | null
  /** Individuals and shared mailboxes have one. */
  readonly account: AccountId | null
  readonly emails: readonly string[]
  readonly displayName?: string
  readonly disabled: boolean
  readonly quota?: Quota
  /** Group/list members. */
  readonly members?: readonly PrincipalId[]
  readonly memberOf?: readonly PrincipalId[]
}

export interface Quota {
  /** RFC 9208 STORAGE in bytes; null = unlimited. */
  readonly storage: number | null
  readonly messages: number | null
  readonly mailboxes: number | null
}

export interface DomainInfo {
  readonly name: DomainName
  readonly tenant: TenantId | null
  /** `local`: mailboxes here; `relay`: accepted and forwarded; `alias`: rewritten to `aliasOf`. */
  readonly kind: 'local' | 'relay' | 'alias'
  readonly aliasOf?: DomainName
  readonly catchAll?: PrincipalId
}

/** How an address resolves at RCPT time and in the delivery step (07 §4.2). */
export type AddressResolution =
  | { readonly type: 'principal'; readonly principal: Principal; readonly detail: string | null }
  | { readonly type: 'alias'; readonly targets: readonly string[] }
  | { readonly type: 'list'; readonly list: Principal; readonly members: readonly string[] }
  | { readonly type: 'forward'; readonly targets: readonly string[]; readonly keepCopy: boolean }
  | { readonly type: 'unknown' }

export interface StoredCredential {
  readonly kind: 'password-hash' | 'scram-sha-256' | 'app-password' | 'totp'
  readonly id: string
  /** App passwords: which protocols may use it. */
  readonly scopes?: readonly string[]
  readonly label?: string
  readonly createdAt: number
  readonly lastUsedAt?: number
}

/**
 * The directory extension point (07 §4.3 `directory/`): internal (SQLite/Postgres), LDAP, SQL, OIDC. Accounts are not
 * config; they live here. A backend that cannot do an operation omits the optional method.
 */
export interface DirectoryBackend {
  readonly name: string
  readonly capabilities: {
    readonly write: boolean
    readonly scram: boolean
    readonly appPasswords: boolean
    readonly groups: boolean
  }
  principal(id: PrincipalId, signal?: Cancellable): Promise<Principal | null>
  /** Login name or email → principal. */
  lookup(login: string, signal?: Cancellable): Promise<Principal | null>
  resolveAddress(address: string, signal?: Cancellable): Promise<AddressResolution>
  domain(name: string, signal?: Cancellable): Promise<DomainInfo | null>
  verifyPassword(
    principal: PrincipalId,
    password: string,
    signal?: Cancellable,
  ): Promise<{ readonly ok: boolean; readonly credential?: 'password' | 'app-password' }>
  /** SCRAM stored key material (RFC 5802 StoredKey/ServerKey/salt/iterations). */
  scramSecrets?(principal: PrincipalId, mechanism: 'SCRAM-SHA-256', signal?: Cancellable): Promise<ScramSecrets | null>
  verifyToken?(token: string, kind: 'oauthbearer' | 'xoauth2', signal?: Cancellable): Promise<PrincipalId | null>
  credentials?(principal: PrincipalId, signal?: Cancellable): Promise<readonly StoredCredential[]>
  /** Admin API CRUD; present when `capabilities.write`. */
  admin?: DirectoryAdmin
}

export interface ScramSecrets {
  readonly salt: Uint8Array
  readonly iterations: number
  readonly storedKey: Uint8Array
  readonly serverKey: Uint8Array
}

export interface DirectoryAdmin {
  upsertPrincipal(p: Omit<Principal, 'id'> & { readonly id?: PrincipalId }, signal?: Cancellable): Promise<Principal>
  deletePrincipal(id: PrincipalId, signal?: Cancellable): Promise<void>
  setPassword(id: PrincipalId, password: string, signal?: Cancellable): Promise<void>
  createAppPassword(
    id: PrincipalId,
    label: string,
    scopes: readonly string[],
    signal?: Cancellable,
  ): Promise<{ readonly credential: StoredCredential; readonly secret: string }>
  revokeCredential(id: PrincipalId, credentialId: string, signal?: Cancellable): Promise<void>
  upsertDomain(d: DomainInfo, signal?: Cancellable): Promise<void>
  deleteDomain(name: DomainName, signal?: Cancellable): Promise<void>
}

/** Auth failures feed `ban/` (07 §4.3) per IP and per account. */
export interface AuthFailureSink {
  record(event: {
    readonly ip: string
    readonly username: string
    readonly protocol: string
    readonly reason: string
    readonly at: number
  }): void
}
