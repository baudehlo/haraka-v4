import type { SaslService } from '@haraka/auth'
import type { StoreService } from '@haraka/store'
import type { ConnectionInfo, DriverConnection, ProtocolHandler } from '@haraka/wire'
import { createImapEngine, type BindableImapEngine, type ImapEngineOptions } from './engine.ts'
import { defaultFramerLimits, type FramerLimits } from './framer.ts'
import type { ParserLimits } from './parser/reader.ts'
import type { ImapEngineEvent, ImapEngineInput } from './session.ts'
import { defaultSettings, ImapSession, type ImapSettings, ImapShared } from './session/session.ts'

export interface ImapHandlerOptions {
  readonly store: StoreService
  readonly sasl: SaslService
  readonly settings?: Partial<ImapSettings>
  readonly shared?: ImapShared
  readonly framer?: Partial<FramerLimits>
  readonly parser?: Partial<ParserLimits>
  readonly preAuthMs?: number
  readonly now?: () => number
}

export interface ImapHandler extends ProtocolHandler<ImapEngineInput, ImapEngineEvent> {
  readonly settings: ImapSettings
  readonly sessions: ReadonlySet<ImapSession>
}

/** Binds the IMAP engine and session to the wire driver (08 §3, WP9). */
export function createImapHandler(opts: ImapHandlerOptions): ImapHandler {
  const settings: ImapSettings = { ...defaultSettings, ...opts.settings }
  const shared = opts.shared ?? new ImapShared()
  const engines = new WeakMap<ConnectionInfo, BindableImapEngine>()
  const sessions = new Map<DriverConnection<ImapEngineInput>, ImapSession>()
  const live = new Set<ImapSession>()
  const framer: FramerLimits = {
    ...defaultFramerLimits,
    maxLiteral: settings.appendLimit,
    maxNonSyncLiteral: settings.literalPlus ? settings.appendLimit : defaultFramerLimits.maxNonSyncLiteral,
    ...opts.framer,
  }
  const engineOpts: ImapEngineOptions = {
    framer,
    parser: { ...(opts.parser ? { limits: opts.parser } : {}) },
    ...(opts.preAuthMs === undefined ? {} : { preAuthMs: opts.preAuthMs }),
  }
  return {
    settings,
    sessions: live,
    createEngine(info) {
      const engine = createImapEngine(engineOpts)
      engines.set(info, engine)
      return engine
    },
    onOpen(conn) {
      engines.get(conn.info)?.bind(conn.id)
      const session = new ImapSession(conn, {
        store: opts.store,
        sasl: opts.sasl,
        settings,
        shared,
        ...(opts.now ? { now: opts.now } : {}),
      })
      sessions.set(conn, session)
      live.add(session)
      session.open()
    },
    onEvent(event, conn) {
      return sessions.get(conn)?.onEvent(event)
    },
    async onClose(conn) {
      const session = sessions.get(conn)
      sessions.delete(conn)
      if (!session) return
      live.delete(session)
      await session.close()
    },
  }
}
