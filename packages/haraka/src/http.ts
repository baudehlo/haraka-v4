import http from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { type Duplex, Readable } from 'node:stream'
import type { Logger } from '@haraka/core'
import type { HttpMount } from './service.ts'

/** Checks the credentials an `operator` or `user` mount needs; null = allowed, else the refusal to send. */
export type HttpAuthCheck = (mount: HttpMount, request: Request, peer: string) => Promise<Response | null>

export interface HttpListenerOptions {
  readonly host: string
  readonly port: number
  readonly tls?: { readonly key: string | Uint8Array; readonly cert: string | Uint8Array }
  readonly mounts: () => readonly HttpMount[]
  readonly authorize: HttpAuthCheck
  readonly log: Logger
}

export interface RunningHttp {
  readonly host: string
  readonly port: number
  close(): Promise<void>
}

/** Longest prefix wins; a prefix matches at a path-segment boundary (`/jmap` serves `/jmap/x`, not `/jmapx`). */
export function matchMount(mounts: readonly HttpMount[], path: string): HttpMount | undefined {
  let best: HttpMount | undefined
  let bestLength = -1
  for (const m of mounts) {
    const p = m.prefix.replace(/\/+$/, '')
    const hit = path === p || path.startsWith(`${p}/`)
    if (hit && p.length > bestLength) {
      best = m
      bestLength = p.length
    }
  }
  return best
}

/** node:http request → WHATWG Request (the mount contract, PLAN §Contracts). */
export function toRequest(req: http.IncomingMessage, secure: boolean, signal: AbortSignal): Request {
  const url = new URL(req.url as string, `${secure ? 'https' : 'http'}://${req.headers.host ?? 'localhost'}`)
  const headers = new Headers()
  for (const [name, values] of Object.entries(req.headersDistinct))
    for (const v of values as string[]) headers.append(name, v)
  const method = req.method as string
  const body = method === 'GET' || method === 'HEAD' ? null : (Readable.toWeb(req) as ReadableStream<Uint8Array>)
  return new Request(url, { method, headers, body, signal, ...(body && { duplex: 'half' }) } as RequestInit)
}

/** WHATWG Response → node:http response, streaming the body. */
export async function sendResponse(res: http.ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string | string[]> = {}
  response.headers.forEach((value, name) => {
    if (name === 'set-cookie') return
    headers[name] = value
  })
  const cookies = response.headers.getSetCookie()
  if (cookies.length) headers['set-cookie'] = cookies
  res.writeHead(response.status, response.statusText, headers)
  if (response.body === null) {
    res.end()
    return
  }
  for await (const chunk of response.body) {
    if (!res.write(chunk)) await new Promise((resolve) => res.once('drain', resolve))
  }
  res.end()
}

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })

/** The one shared HTTP(S) listener: JMAP, webmail, admin API and autoconfig by prefix (PLAN §Contracts). */
export async function startHttp(opts: HttpListenerOptions): Promise<RunningHttp> {
  const log = opts.log.child({ scope: 'admin', origin: 'http' })
  const secure = opts.tls !== undefined
  const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    const run = async () => {
      const request = toRequest(req, secure, controller.signal)
      const path = new URL(request.url).pathname
      const mount = matchMount(opts.mounts(), path)
      if (mount === undefined) return sendResponse(res, text(404, 'not found\n'))
      const refused = await opts.authorize(mount, request, req.socket.remoteAddress as string)
      if (refused !== null) return sendResponse(res, refused)
      return sendResponse(
        res,
        await mount.handle(request, controller.signal, { ip: req.socket.remoteAddress as string, secure }),
      )
    }
    run().catch((err: unknown) => {
      log.error(`${req.method} ${req.url} failed: ${(err as Error).message}`, err as Error)
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'text/plain' })
        res.end('internal error\n')
      } else res.destroy()
    })
  }
  const pem = (v: string | Uint8Array) => (typeof v === 'string' ? v : Buffer.from(v))
  const server = opts.tls
    ? https.createServer({ key: pem(opts.tls.key), cert: pem(opts.tls.cert) }, handler)
    : http.createServer(handler)
  server.on('upgrade', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    const mount = matchMount(opts.mounts(), new URL(req.url as string, 'http://x').pathname)
    if (mount?.upgrade) mount.upgrade(req, socket, head)
    else socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port, opts.host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const port = (server.address() as AddressInfo).port
  log.info(`http listening on ${opts.host}:${port}`)
  return {
    host: opts.host,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
