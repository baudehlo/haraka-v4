import dgram from 'node:dgram'
import net from 'node:net'
import {
  DNS_RCODE,
  DNS_TYPES,
  decodeMessage,
  encodeResponse,
  type RData,
  typeName,
  type WireRecord,
} from '@haraka/outbound'

/** A name's records by type; `secure` sets the AD bit on its answers, `bogus` answers SERVFAIL (as a validator does). */
export interface ServedName {
  readonly records?: readonly RData[]
  readonly cname?: string
  readonly secure?: boolean
  readonly bogus?: boolean
  readonly refused?: boolean
}

export interface DnsServer {
  readonly port: number
  /** Queries seen, as `TYPE name`. */
  readonly queries: string[]
  close(): Promise<void>
}

/**
 * A tiny validating-resolver stand-in on 127.0.0.1 (UDP and TCP, one OS-chosen port): it answers from `zone`, sets AD
 * for secure names, SERVFAIL for bogus ones, and with `truncateUdp` sends TC over UDP so clients retry over TCP.
 */
export async function startDnsServer(
  zone: Readonly<Record<string, ServedName>>,
  opts: { readonly truncateUdp?: boolean; readonly silent?: boolean; readonly wrongId?: boolean } = {},
): Promise<DnsServer> {
  const queries: string[] = []
  const answer = (query: Buffer, overUdp: boolean): Buffer => {
    const q = decodeMessage(query)
    const qname = q.question?.name ?? ''
    const qtype = q.question?.type ?? 0
    queries.push(`${typeName(qtype) ?? qtype} ${qname}`)
    const base = { id: opts.wrongId ? (q.id + 1) & 0xffff : q.id, question: q.question }
    if (overUdp && opts.truncateUdp)
      return encodeResponse({ ...base, flags: { tc: true, rd: true, ra: true }, answers: [] })
    const answers: WireRecord[] = []
    let name = qname
    let entry = zone[name]
    let secure = entry?.secure ?? false
    for (let hops = 0; entry?.cname && qtype !== DNS_TYPES.CNAME && hops < 8; hops++) {
      answers.push({ name, ttl: 60, data: { type: 'CNAME', name: entry.cname } })
      name = entry.cname
      entry = zone[name]
      secure &&= entry?.secure ?? false
    }
    if (entry?.bogus)
      return encodeResponse({ ...base, flags: { rd: true, ra: true, rcode: DNS_RCODE.SERVFAIL }, answers: [] })
    if (entry?.refused)
      return encodeResponse({ ...base, flags: { rd: true, ra: true, rcode: DNS_RCODE.REFUSED }, answers: [] })
    if (!entry) {
      return encodeResponse({ ...base, flags: { rd: true, ra: true, ad: secure, rcode: DNS_RCODE.NXDOMAIN }, answers })
    }
    if (entry.cname && qtype === DNS_TYPES.CNAME)
      answers.push({ name, ttl: 60, data: { type: 'CNAME', name: entry.cname } })
    for (const d of entry.records ?? []) {
      if (d.type !== 'OTHER' && DNS_TYPES[d.type] === qtype) answers.push({ name, ttl: 300, data: d })
    }
    return encodeResponse({ ...base, flags: { rd: true, ra: true, ad: secure }, answers })
  }
  const tcp = net.createServer((s) => {
    let buf = Buffer.alloc(0)
    s.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      if (buf.length < 2 || buf.length < 2 + buf.readUInt16BE(0)) return
      const reply = answer(buf.subarray(2, 2 + buf.readUInt16BE(0)), false)
      const len = Buffer.alloc(2)
      len.writeUInt16BE(reply.length)
      s.end(Buffer.concat([len, reply]))
    })
    s.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve))
  const port = (tcp.address() as net.AddressInfo).port
  // the same number for UDP: a client falls back from UDP to TCP on one server address
  const udp = dgram.createSocket('udp4')
  udp.on('message', (msg, rinfo) => {
    if (!opts.silent) udp.send(answer(msg, true), rinfo.port, rinfo.address)
  })
  await new Promise<void>((resolve) => udp.bind(port, '127.0.0.1', resolve))
  return {
    port,
    queries,
    close: () =>
      new Promise<void>((resolve) => {
        udp.close()
        tcp.close(() => resolve())
      }),
  }
}
