import { randomUUID } from 'node:crypto'
import { AbortError, type LogContext, type Logger, type SessionId } from '@haraka/core'
import type { ConnectionInfo, DriverConnection, EngineAction, ProtocolHandler } from '@haraka/wire'
import type { InjectedConnection } from './server.ts'

/**
 * A connection over an in-memory pipe (the test kit's `server.inject`): the real engine and session with no socket.
 * Engine actions run as the wire driver runs them: writes are collected, events reach the handler one at a time.
 */
export function injectConnection<In, Ev>(
  handler: ProtocolHandler<In, Ev>,
  info: ConnectionInfo,
  baseLog: Logger,
): InjectedConnection {
  const id = randomUUID().toUpperCase() as SessionId
  const engine = handler.createEngine(info)
  const abort = new AbortController()
  let out: Uint8Array[] = []
  let queue: Promise<void> = Promise.resolve()
  let closed = false
  let opened: Promise<void> = Promise.resolve()
  let log = baseLog.child({ conn_id: id })
  let readers: (() => void)[] = []
  const wake = () => {
    const r = readers
    readers = []
    for (const fn of r) fn()
  }
  const perform = (actions: readonly EngineAction<Ev>[]): void => {
    for (const a of actions) {
      switch (a.type) {
        case 'write':
          out.push(a.bytes)
          break
        case 'event':
          queue = queue
            .then(() => handler.onEvent(a.event, conn))
            .catch((err: unknown) => {
              log.error(`session handler failed: ${(err as Error).message}`, err as Error)
            })
          break
        case 'close':
          end()
          break
        default:
          break
      }
    }
    queue = queue.then(wake)
  }
  const end = () => {
    if (closed) return
    closed = true
    abort.abort(new AbortError('ABORT_DISCONNECT', 'connection closed'))
    perform(engine.transport({ type: 'eof' }))
    queue = queue.then(() => handler.onClose?.(conn)).then(wake)
  }
  const conn: DriverConnection<In> = {
    id,
    info,
    get log() {
      return log
    },
    signal: abort.signal,
    submit: (input) => perform(engine.submit(input)),
    rebind: (context: Partial<LogContext>) => {
      log = baseLog.child({ conn_id: id, ...context })
    },
    close: () => end(),
  }
  opened = Promise.resolve(handler.onOpen?.(conn)).then(wake)
  const settle = async () => {
    await opened
    let before: Promise<void>
    do {
      before = queue
      await before
      await new Promise((resolve) => setImmediate(resolve))
    } while (before !== queue)
  }
  return {
    write(bytes) {
      opened = opened.then(() => perform(engine.push(typeof bytes === 'string' ? Buffer.from(bytes) : bytes)))
    },
    async read(signal) {
      signal?.throwIfAborted()
      await settle()
      const data = Buffer.concat(out)
      out = []
      return data
    },
    async end() {
      await settle()
      end()
      await settle()
    },
  }
}
