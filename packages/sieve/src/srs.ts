import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Sender Rewriting Scheme (the Shevek/Mail::SRS convention): a forwarded message's envelope sender becomes an address
 * in our domain that SPF accepts and that maps bounces back to the original sender.
 *   SRS0=HHHH=TT=domain=local@forwarder        (first hop)
 *   SRS1=HHHH=srs-host==HHHH=TT=domain=local@forwarder   (an already rewritten sender)
 */
export interface SrsOptions {
  readonly secret: string
  /** The domain rewritten senders use. */
  readonly domain: string
  /** Days a rewritten address stays valid for bounces. Default 21. */
  readonly maxAgeDays?: number
  readonly now?: () => number
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const DAY_MS = 86_400_000

function stamp(now: number): string {
  const days = Math.floor(now / DAY_MS) % 1024
  return `${BASE32[days >> 5]}${BASE32[days & 31]}`
}

function stampAge(tt: string, now: number): number | null {
  if (tt.length !== 2) return null
  const hi = BASE32.indexOf((tt[0] as string).toUpperCase())
  const lo = BASE32.indexOf((tt[1] as string).toUpperCase())
  if (hi < 0 || lo < 0) return null
  const then = (hi << 5) | lo
  return (Math.floor(now / DAY_MS) - then + 1024) % 1024
}

function hash(secret: string, ...parts: string[]): string {
  return createHmac('sha1', secret).update(parts.join('').toLowerCase()).digest('base64').slice(0, 4)
}

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a.toLowerCase()), Buffer.from(b.toLowerCase()))

export function srsForward(sender: string, opts: SrsOptions): string {
  if (!sender) return sender
  const at = sender.lastIndexOf('@')
  if (at < 0) return sender
  const local = sender.slice(0, at)
  const domain = sender.slice(at + 1)
  if (domain.toLowerCase() === opts.domain.toLowerCase() && /^SRS[01][=+-]/i.test(local)) return sender
  const m0 = /^SRS0([=+-])(.*)$/i.exec(local)
  if (m0) {
    const rest = m0[2] as string
    return `SRS1=${hash(opts.secret, domain, rest)}=${domain}==${rest}@${opts.domain}`
  }
  const m1 = /^SRS1[=+-][^=]{4}=([^=]+)==(.*)$/i.exec(local)
  if (m1) {
    const [, host, rest] = m1 as unknown as [string, string, string]
    return `SRS1=${hash(opts.secret, host, rest)}=${host}==${rest}@${opts.domain}`
  }
  const tt = stamp((opts.now ?? Date.now)())
  return `SRS0=${hash(opts.secret, tt, domain, local)}=${tt}=${domain}=${local}@${opts.domain}`
}

/** The address a bounce to a rewritten sender goes to; null when it is not ours, forged or expired. */
export function srsReverse(address: string, opts: SrsOptions): string | null {
  const at = address.lastIndexOf('@')
  if (at < 0 || address.slice(at + 1).toLowerCase() !== opts.domain.toLowerCase()) return null
  const local = address.slice(0, at)
  const now = (opts.now ?? Date.now)()
  const m1 = /^SRS1[=+-]([^=]{4})=([^=]+)==(.*)$/i.exec(local)
  if (m1) {
    const [, h, host, rest] = m1 as unknown as [string, string, string, string]
    if (!same(h, hash(opts.secret, host, rest))) return null
    return `SRS0=${rest}@${host}`
  }
  const m0 = /^SRS0[=+-]([^=]{4})=([^=]{2})=([^=]+)=(.+)$/i.exec(local)
  if (!m0) return null
  const [, h, tt, domain, user] = m0 as unknown as [string, string, string, string, string]
  if (!same(h, hash(opts.secret, tt, domain, user))) return null
  const age = stampAge(tt, now)
  if (age === null || age > (opts.maxAgeDays ?? 21)) return null
  return `${user}@${domain}`
}
