import { Resolver } from 'node:dns/promises'
import { type DnsRecordMap, type DnsRecordType, type DnsResolver, HarakaError } from '@haraka/core'

/**
 * The system resolver for the quickstart's doctor, outside a running server. The server's own (`haraka`'s
 * `systemResolver`) is not exported; docs/s-admin/requests.md asks for it, and this goes away then.
 */
export function systemDns(resolver = new Resolver({ timeout: 3000, tries: 2 })): DnsResolver {
  const lookup = async (name: string, type: DnsRecordType): Promise<unknown[]> => {
    switch (type) {
      case 'A':
        return resolver.resolve4(name)
      case 'AAAA':
        return resolver.resolve6(name)
      case 'MX':
        return resolver.resolveMx(name)
      case 'TXT':
        return (await resolver.resolveTxt(name)).map((parts) => parts.join(''))
      case 'CNAME':
        return resolver.resolveCname(name)
      case 'SRV':
        return resolver.resolveSrv(name)
      case 'PTR':
        return resolver.resolvePtr(name)
      default:
        throw new HarakaError('DNS_UNSUPPORTED', `${type} lookups need a DNSSEC-aware resolver`, { temporary: false })
    }
  }
  return {
    async resolve<K extends DnsRecordType>(name: string, type: K) {
      try {
        return {
          records: (await lookup(name, type)) as DnsRecordMap[K][],
          authenticated: false,
          ttl: 0,
          nxdomain: false,
        }
      } catch (err) {
        const code = (err as { code?: string }).code ?? ''
        if (code === 'ENOTFOUND' || code === 'ENODATA')
          return { records: [], authenticated: false, ttl: 0, nxdomain: code === 'ENOTFOUND' }
        if (err instanceof HarakaError) throw err
        throw new HarakaError(`DNS_${code || 'FAILED'}`, `${type} ${name}: ${(err as Error).message}`, {
          temporary: true,
          cause: err,
        })
      }
    },
  }
}
