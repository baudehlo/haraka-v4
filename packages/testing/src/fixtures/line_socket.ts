// biome-ignore-all lint/suspicious/noImplicitAnyLet: ported from haraka-test-fixtures 1.7.2 as written
// biome-ignore-all lint/suspicious/noAssignInExpressions: ported from haraka-test-fixtures 1.7.2 as written
import { EventEmitter } from 'node:events'

import { stub } from './stub.ts'

export class Socket extends EventEmitter {
  port: unknown
  host: unknown
  setTimeout = stub()
  setKeepAlive = stub()
  destroy = stub()
  writable = true
  readable = true

  constructor(port?: unknown, host?: unknown) {
    super()
    this.port = port
    this.host = host
    let pending = ''
    this.on('data', (data) => {
      pending += data
      let nl
      while ((nl = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, nl + 1)
        pending = pending.slice(nl + 1)
        this.emit('line', line)
      }
    })
    this.on('end', () => {
      if (pending.length) this.emit('line', pending)
      pending = ''
    })
  }

  write(data: unknown, _encoding?: unknown, callback?: () => void) {
    this.emit('data', data)
    callback?.()
    return true
  }

  end(data?: unknown, encoding?: unknown, callback?: () => void) {
    if (data) this.write(data, encoding)
    this.writable = false
    this.emit('end')
    callback?.()
  }
}

export function connect(port: unknown, host: unknown, cb?: () => void) {
  const sock = new Socket(port, host)
  if (cb) sock.on('connect', cb)
  return sock
}
