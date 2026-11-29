import { saslServiceRef } from '@haraka/auth'
import { schema } from '@haraka/config'
import { storeServiceRef } from '@haraka/store'
import type { HarakaService, ServiceFactory } from 'haraka'
import { pop3ConfigShape } from './config.ts'
import { createPop3Handler } from './handler.ts'
import { createPop3Shared } from './session.ts'

/**
 * The POP3 service: `pop3` (110, STLS) and `pop3s` (995, implicit TLS, RFC 8314). The server owns the listeners and
 * their TLS mode; this only supplies the handlers.
 */
export const createPop3Service: ServiceFactory = async (ctx): Promise<HarakaService> => {
  const handle = await ctx.config.load('pop3.ini', schema(pop3ConfigShape))
  const common = {
    sasl: ctx.services.get(saslServiceRef),
    store: ctx.services.get(storeServiceRef),
    config: () => handle.current().value,
    shared: createPop3Shared(),
  }
  return {
    name: 'pop3',
    tcp: [
      { listener: 'pop3', handler: createPop3Handler({ ...common, starttls: true }) },
      { listener: 'pop3s', handler: createPop3Handler({ ...common, starttls: false }) },
    ],
  }
}
