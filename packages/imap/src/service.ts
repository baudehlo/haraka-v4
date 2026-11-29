import { directoryServiceRef, saslServiceRef } from '@haraka/auth'
import { schema } from '@haraka/config'
import { storeServiceRef } from '@haraka/store'
import type { HarakaService, ServiceFactory } from 'haraka'
import { type ImapConfig, imapConfigShape } from './config.ts'
import { createImapHandler } from './handler.ts'
import { type ImapSettings, ImapShared } from './session/session.ts'

/** `imap.ini` values as session settings; `starttls` is the listener's (143 offers it, 993 is already TLS). */
export function settingsFromConfig(c: ImapConfig, starttls: boolean, hostname: string): Partial<ImapSettings> {
  const x = c.extensions
  return {
    hostname,
    greeting: c.main.greeting,
    rev2: c.main.rev2,
    loginRequiresTls: c.main.login_requires_tls,
    starttls,
    appendLimit: c.limits.append_limit,
    sessionsPerAccount: c.limits.sessions_per_account,
    sessionsPerIp: c.limits.sessions_per_ip,
    compress: x.compress,
    condstore: x.condstore,
    qresync: x.qresync,
    sort: x.sort,
    thread: x.thread,
    acl: x.acl,
    metadata: x.metadata,
    uidonly: x.uidonly,
    disabled: x.disabled,
  }
}

/**
 * The IMAP service (08 §3): `imap` (143, STARTTLS) and `imaps` (993, implicit TLS, RFC 8314). The server owns the
 * listeners and their TLS mode; this supplies the handlers. Both share one process-wide session state.
 */
export const createImapService: ServiceFactory = async (ctx): Promise<HarakaService> => {
  const handle = await ctx.config.load('imap.ini', schema(imapConfigShape))
  const shared = new ImapShared()
  const directory = ctx.services.find(directoryServiceRef)
  const common = {
    store: ctx.services.get(storeServiceRef),
    sasl: ctx.services.get(saslServiceRef),
    shared,
    ...(directory ? { directory } : {}),
  }
  const hostname = (await import('node:os')).hostname()
  const settings = (starttls: boolean) => () => settingsFromConfig(handle.current().value, starttls, hostname)
  const imap = createImapHandler({
    ...common,
    settings: settings(true),
    preAuthMs: handle.current().value.timeouts.pre_auth,
  })
  const imaps = createImapHandler({
    ...common,
    settings: settings(false),
    preAuthMs: handle.current().value.timeouts.pre_auth,
  })
  return {
    name: 'imap',
    tcp: [
      { listener: 'imap', handler: imap },
      { listener: 'imaps', handler: imaps },
    ],
    health: () => [{ name: 'imap', ok: true, detail: `${imap.sessions.size + imaps.sessions.size} sessions` }],
  }
}
