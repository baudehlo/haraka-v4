import assert from 'node:assert/strict'
import tls from 'node:tls'
import zlib from 'node:zlib'
import { describe, it } from 'node:test'
import type { CertStore } from '@haraka/core'
import { createWireDriver, type ProtocolHandler } from '../src/index.ts'
import { captureLog, cert, Client, driverOptions, key, type LineEvent, LineEngine } from './support.ts'

// Bytes a client sends while the server is still setting up a layer (TLS, inflate) belong to that layer: an iPhone's
// ClientHello lost this way left IMAPS in "TLS handshake timeout".

/** A certificate store that answers after `ms`, as a store doing I/O does. */
const slowStore = (ms: number): CertStore => ({
  name: 'slow',
  lookup: () =>
    new Promise((resolve) => setTimeout(() => resolve({ key, cert, names: ['localhost'], notAfter: 0 }), ms)),
})

function handler(): ProtocolHandler<string, LineEvent> {
  return {
    createEngine: () => new LineEngine(),
    onOpen: (conn) => conn.submit('HELLO'),
    onEvent: (ev, conn) => {
      if ('line' in ev) conn.submit(`echo ${ev.line}`)
    },
  }
}

async function listen(mode: 'implicit' | 'starttls', store: CertStore) {
  const opts = driverOptions({}, mode)
  const { log } = captureLog()
  const listener = await createWireDriver().listen(
    { options: { ...opts, tls: { ...opts.tls, certStore: store } }, handler: handler(), reusePort: false, backlog: 16 },
    log,
  )
  return { listener, port: listener.info.port }
}

const secureClient = (socket: tls.TLSSocket) => new Client(socket)

describe('bytes that arrive before the next layer is attached', () => {
  it('implicit TLS: a ClientHello sent while the certificate is still loading', async () => {
    const { listener, port } = await listen('implicit', slowStore(100))
    const secure = tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false })
    const c = secureClient(secure)
    await c.until('HELLO')
    secure.destroy()
    await listener.drain(100)
  })

  it('STARTTLS: a ClientHello sent while the certificate is still loading', async () => {
    const { listener, port } = await listen('starttls', slowStore(100))
    const c = await Client.connect(port)
    await c.until('HELLO')
    c.socket.write('STARTTLS\r\n')
    await c.until('GO')
    const secure = tls.connect({ socket: c.socket, rejectUnauthorized: false })
    const s = secureClient(secure)
    secure.write('ping\r\n')
    await s.until('echo ping')
    secure.destroy()
    await listener.drain(100)
  })

  it('COMPRESS: a compressed command sent right behind the OK', async () => {
    const { listener, port } = await listen('starttls', slowStore(0))
    const c = await Client.connect(port)
    await c.until('HELLO')
    const deflate = zlib.createDeflateRaw()
    const inflate = zlib.createInflateRaw()
    let plain = ''
    inflate.on('data', (d: Buffer) => {
      plain += d.toString()
    })
    c.socket.on('data', (d: Buffer) => {
      const text = d.toString('latin1')
      const at = text.indexOf('DEFLATE\r\n')
      if (at >= 0 && d.length > at + 9) inflate.write(d.subarray(at + 9))
      else if (c.data.includes('DEFLATE\r\n') && at < 0) inflate.write(d)
    })
    c.socket.write('COMPRESS 1\r\n')
    await c.until('DEFLATE')
    deflate.on('data', (d: Buffer) => c.socket.write(d))
    deflate.write('ping\r\n')
    deflate.flush(zlib.constants.Z_SYNC_FLUSH)
    for (let i = 0; i < 100 && !plain.includes('echo ping'); i++) await new Promise((r) => setTimeout(r, 20))
    assert.match(plain, /echo ping/)
    c.socket.destroy()
    await listener.drain(100)
  })
})
