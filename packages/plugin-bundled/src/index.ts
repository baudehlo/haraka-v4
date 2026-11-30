import type { AnyPluginDefinition } from '@haraka/core'
import { builtInNotices } from './notices.ts'
import { statusPlugin } from './status.ts'
import { smtpForwardPlugin } from './smtp-forward.ts'
export { smtpProxyPlugin } from './smtp-proxy.ts'
import { smtpProxyPlugin } from './smtp-proxy.ts'
import { toobusyPlugin } from './toobusy.ts'

export { lagMeter, type LagMeter, toobusyPlugin } from './toobusy.ts'
export { statusCommand, statusPlugin } from './status.ts'
export { builtInNotices } from './notices.ts'
export { valueFile } from './define.ts'
export {
  type ForwardConfig,
  type ForwardRoute,
  forwardSchema,
  routeFor,
  smtpForwardPlugin,
} from './smtp-forward.ts'

/** Every native port, for the server's built-in list: each loads only when config/plugins names it. */
export function bundledPlugins(): AnyPluginDefinition[] {
  return [toobusyPlugin(), statusPlugin, smtpForwardPlugin(), smtpProxyPlugin(), ...builtInNotices]
}
