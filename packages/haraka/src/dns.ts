import { Resolver } from 'node:dns/promises'
import { type DnsAnswer, type DnsRecordMap, type DnsRecordType, type DnsResolver, HarakaError } from '@haraka/core'

const TEMPORARY = new Set(['ETIMEOUT', 'ESERVFAIL', 'ECONNREFUSED', 'EREFUSED', 'ECANCELLED'])
const NXDOMAIN = new Set(['ENOTFOUND'])
const EMPTY = new Set(['ENODATA'])

/** The default DNS service: node:dns with the system resolvers. No DNSSEC AD bit, so `authenticated` is false. */
export function systemResolver(resolver = new Resolver()): DnsResolver {
  const answer = <T>(records: readonly T[], nxdomain = false): DnsAnswer<T> => ({
    records,
    authenticated: false,
    ttl: 0,
    nxdomain,
  })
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
      case 'PTR':
        return resolver.resolvePtr(name)
      case 'CNAME':
        return resolver.resolveCname(name)
      case 'NS':
        return resolver.resolveNs(name)
      case 'SRV':
        return resolver.resolveSrv(name)
      case 'SOA':
        return [await resolver.resolveSoa(name)]
      case 'TLSA':
        throw new HarakaError('DNS_UNSUPPORTED', 'TLSA lookups need a DNSSEC-aware resolver', { temporary: false })
    }
  }
  return {
    async resolve<K extends DnsRecordType>(name: string, type: K, signal?: AbortSignal) {
      signal?.throwIfAborted()
      const onAbort = () => resolver.cancel()
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        return answer((await lookup(name, type)) as DnsRecordMap[K][])
      } catch (err) {
        const code = (err as { code?: string }).code ?? ''
        if (NXDOMAIN.has(code)) return answer([], true)
        if (EMPTY.has(code)) return answer([])
        if (err instanceof HarakaError) throw err
        throw new HarakaError(`DNS_${code || 'FAILED'}`, `${type} ${name}: ${(err as Error).message}`, {
          temporary: TEMPORARY.has(code),
          cause: err,
        })
      } finally {
        signal?.removeEventListener('abort', onAbort)
      }
    },
  }
}
