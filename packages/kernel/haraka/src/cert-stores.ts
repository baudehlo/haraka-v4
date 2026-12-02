import type { Cancellable, CertStore, TlsCredentials } from '@haraka/core'

/**
 * The certificate source every TLS listener uses: stores registered through `certStoresExtensionPoint` (plugins) or
 * `HarakaService.certStores` (services, e.g. ACME), in registration order, then tls.ini's certificate. `watch`
 * subscribes to every registered store, so a renewed certificate replaces the cached SecureContext.
 */
export function layeredCertStore(stores: readonly CertStore[], fallback: TlsCredentials | null): CertStore {
  return {
    name: 'server',
    async lookup(servername: string | null, signal?: Cancellable): Promise<TlsCredentials | null> {
      if (servername !== null) {
        for (const store of stores) {
          const creds = await store.lookup(servername, signal)
          if (creds) return creds
        }
      }
      return fallback
    },
    watch(onChange, signal) {
      for (const store of stores) store.watch?.(onChange, signal)
    },
  }
}
