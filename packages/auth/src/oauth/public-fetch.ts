import type { LookupAddress } from 'node:dns'
import { lookup as dnsLookup } from 'node:dns/promises'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'

/**
 * Addresses a server-side fetch of a URL an untrusted party chose must never reach: loopback, private, link-local,
 * shared, documentation, benchmarking, multicast and reserved ranges, and IPv6 forms that embed an IPv4 address
 * (mapped, NAT64, 6to4, Teredo). RFC 6890 special-purpose registries.
 */
const SPECIAL: readonly (readonly [string, number, 'ipv4' | 'ipv6'])[] = [
  ['0.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['127.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'],
  ['192.0.2.0', 24, 'ipv4'],
  ['192.88.99.0', 24, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['198.18.0.0', 15, 'ipv4'],
  ['198.51.100.0', 24, 'ipv4'],
  ['203.0.113.0', 24, 'ipv4'],
  ['224.0.0.0', 4, 'ipv4'],
  ['240.0.0.0', 4, 'ipv4'],
  ['::', 128, 'ipv6'],
  ['::1', 128, 'ipv6'],
  ['64:ff9b::', 96, 'ipv6'],
  ['64:ff9b:1::', 48, 'ipv6'],
  ['100::', 64, 'ipv6'],
  ['2001::', 32, 'ipv6'],
  ['2001:db8::', 32, 'ipv6'],
  ['2002::', 16, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
  ['fec0::', 10, 'ipv6'],
  ['ff00::', 8, 'ipv6'],
]
const special = new BlockList()
for (const [network, prefix, type] of SPECIAL) special.addSubnet(network, prefix, type)

/**
 * A global unicast address: not in any special-purpose range. False for anything that is not an IP address, and for
 * IPv4-mapped IPv6 (`::ffff:0:0/96` is left out of the list: a BlockList applies such a range to every IPv4 address).
 */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 0 || /^::ffff:/i.test(ip)) return false
  return !special.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

export interface PublicFetchOptions {
  readonly maxBytes: number
  readonly timeoutMs: number
  /** Seams for tests: name resolution, the address rule and the TLS trust store. */
  readonly lookup?: (host: string) => Promise<readonly LookupAddress[]>
  readonly allow?: (ip: string) => boolean
  readonly ca?: string | Buffer
}

export class PublicFetchError extends Error {}

/**
 * GET an https URL chosen by an untrusted party (SSRF, MCP authorization security considerations): every address the
 * name resolves to must be public, and the connection goes to one of those checked addresses, so a second DNS answer
 * cannot point it elsewhere (rebinding). No redirects; the body is cut off at `maxBytes`.
 */
export async function publicFetch(url: string, options: PublicFetchOptions): Promise<Response> {
  const u = new URL(url)
  if (u.protocol !== 'https:') throw new PublicFetchError('https only')
  const allow = options.allow ?? isPublicAddress
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await (options.lookup ?? ((h) => dnsLookup(h, { all: true, verbatim: true })))(host)
  const refused = addresses.find((a) => !allow(a.address))
  if (refused || addresses.length === 0)
    throw new PublicFetchError(`${host} resolves to a non-public address ${refused?.address ?? '(none)'}`)
  const [target] = addresses as [LookupAddress]
  return new Promise((resolve, reject) => {
    const request = https.get(
      {
        host: target.address,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        servername: isIP(host) ? undefined : host,
        headers: { host: u.host, accept: 'application/json' },
        timeout: options.timeoutMs,
        ...(options.ca ? { ca: options.ca } : {}),
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > options.maxBytes) {
            res.destroy()
            reject(new PublicFetchError(`more than ${options.maxBytes} bytes`))
          } else chunks.push(chunk)
        })
        res.on('end', () => {
          const status = res.statusCode ?? 0
          // only a 2xx answer carries a document; Response refuses a body on 204 and statuses outside 200-599
          const ok = status >= 200 && status < 300 && status !== 204 && status !== 205
          resolve(ok ? new Response(Buffer.concat(chunks), { status }) : new Response(null, { status: 502 }))
        })
        res.on('error', reject)
      },
    )
    request.on('timeout', () => request.destroy(new PublicFetchError('timed out')))
    request.on('error', reject)
  })
}
