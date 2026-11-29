import net from 'node:net'
import { randomUUID } from 'node:crypto'
import type { ListenerInfo, Logger, SessionId, TlsInfo } from '@haraka/core'
import {
  type ConnectionInfo,
  type DriverConnection,
  type DriverOptions,
  normaliseIp,
  type ProtocolHandler,
  SocketConnection,
  type TlsOptions,
  tlsInfo,
  upgrade,
} from '@haraka/wire'

export interface DialTarget {
  /** The address dialled. */
  readonly ip: string
  readonly port: number
  /** SNI and the certificate name check: the MX or relay host name. */
  readonly servername: string
  readonly localAddress?: string
  readonly tls: TlsOptions
  readonly connectTimeoutMs: number
  readonly idleMs: number
}

export type Dialer = <In, Ev>(
  target: DialTarget,
  handler: ProtocolHandler<In, Ev>,
  log: Logger,
  signal?: AbortSignal,
) => Promise<DriverConnection<In>>

/**
 * `WireDriver.connect` with a server name apart from the address, so an MX dialled by IP is verified against its
 * name (requested in docs/s-outbound/requests.md; replace with `connect` once the driver takes `servername`).
 */
export const socketDialer: Dialer = async (target, handler, log, signal) => {
  signal?.throwIfAborted()
  const raw = await new Promise<net.Socket>((resolve, reject) => {
    const socket = net.connect({
      host: target.ip,
      port: target.port,
      ...(target.localAddress && { localAddress: target.localAddress }),
    })
    const fail = (err: Error) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      socket.destroy()
      reject(err)
    }
    const timer = setTimeout(
      () => fail(Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' })),
      target.connectTimeoutMs,
    )
    const onAbort = () => fail(signal?.reason as Error)
    signal?.addEventListener('abort', onAbort, { once: true })
    socket.once('error', fail)
    socket.once('connect', () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      socket.off('error', fail)
      resolve(socket)
    })
  })
  const side = { server: false, tls: target.tls, contexts: null, servername: target.servername }
  let s: net.Socket = raw
  let tls: TlsInfo | null = null
  if (target.tls.mode === 'implicit') {
    const secure = await upgrade(raw, side, target.tls.handshakeTimeoutMs)
    tls = tlsInfo(secure)
    s = secure
  }
  const info: ConnectionInfo = {
    remote: { ip: normaliseIp(raw.remoteAddress), port: raw.remotePort ?? 0 },
    local: { ip: normaliseIp(raw.localAddress), port: raw.localPort ?? 0 },
    proxy: null,
    tls,
  }
  const options: DriverOptions = {
    listener: { name: 'outbound' as ListenerInfo['name'], protocol: 'smtp', host: '', port: 0, implicitTls: false },
    tls: target.tls,
    proxy: { enabled: false, versions: [], trusted: [], headerTimeoutMs: 0 },
    timeouts: { idleMs: target.idleMs, writeStallMs: 60_000 },
    backpressure: { readHighWaterMark: 1 << 20, writeHighWaterMark: 1 << 20, corkPerTurn: true },
    logProtocol: false,
  }
  const conn = new SocketConnection(s, info, handler, options, side, log, randomUUID().toUpperCase() as SessionId)
  signal?.addEventListener('abort', () => conn.destroy('ABORT_SHUTDOWN'), { once: true })
  await conn.open()
  return conn
}
