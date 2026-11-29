import { createExtensionPoint, createServiceRef } from '@haraka/core'
import type { AuthFailureSink, DirectoryBackend } from './directory.ts'
import type { SaslMechanism, SaslService } from './sasl.ts'

export type * from './sasl.ts'
export type * from './directory.ts'

export const saslServiceRef = createServiceRef<SaslService>('auth.sasl')
export const directoryServiceRef = createServiceRef<DirectoryBackend>('auth.directory')
export const authFailureSinkRef = createServiceRef<AuthFailureSink>('auth.failures')

export const saslMechanismsExtensionPoint = createExtensionPoint<{ add(mechanism: SaslMechanism): void }>(
  'auth.saslMechanisms',
)
/** One directory per server; several register only when routing by domain or tenant (first match wins). */
export const directoryBackendsExtensionPoint = createExtensionPoint<{
  add(
    backend: DirectoryBackend,
    match?: { readonly domains?: readonly string[]; readonly tenants?: readonly string[] },
  ): void
}>('auth.directoryBackends')

export * from './password.ts'
export * from './sasl/scram.ts'
export * from './sasl/exchange.ts'
export * from './sasl/authenticator.ts'
export * from './sasl/mechanisms.ts'
export * from './sasl/service.ts'
export * from './directory/errors.ts'
export * from './directory/sql-db.ts'
export * from './directory/resolve.ts'
export * from './directory/schema.ts'
export * from './directory/sql.ts'
export * from './directory/sqlite.ts'
export * from './directory/postgres.ts'
export * from './directory/sql-kv.ts'
export * from './totp.ts'
export * from './oidc.ts'
export * from './web/http.ts'
export * from './web/sessions.ts'
export * from './web/web-auth.ts'
export * from './web/admin.ts'
