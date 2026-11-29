import { banServiceRef } from '@haraka/ban'
import { definePluginFor, disconnect } from '@haraka/core'
import type { SmtpHooks } from '@haraka/smtp'

const definePlugin = definePluginFor<SmtpHooks>()

/**
 * Refuses SMTP connections from banned addresses with a 421 and a close, before the greeting. List it in
 * config/plugins as `@haraka/auth/ban-plugin` until the listeners consult `banServiceRef` themselves.
 */
export const banPlugin = definePlugin({
  name: 'auth_ban',
  hooks: {
    async connect(ctx) {
      const ban = ctx.services.find(banServiceRef)
      if (!ban) return
      const verdict = await ban.isBanned(ctx.remote.ip, ctx.signal)
      if (!verdict.banned) return
      ctx.log.info(`refused banned ${ctx.remote.ip}: ${verdict.reason ?? 'auto-ban'}`)
      return disconnect(421, '4.7.0', 'Too many failed logins from your address; try again later')
    },
  },
})

export default banPlugin
