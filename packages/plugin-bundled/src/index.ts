import type { AnyPluginDefinition } from '@haraka/core'
import { builtInNotices } from './notices.ts'
import { statusPlugin } from './status.ts'
import { flatFilePlugin } from './flat-file.ts'
import { lmtpPlugin } from './lmtp.ts'
import { smtpForwardPlugin } from './smtp-forward.ts'
export { smtpProxyPlugin } from './smtp-proxy.ts'
export { type FlatFileConfig, flatFileDirectory, flatFilePlugin, flatFileSchema } from './flat-file.ts'
export { type LmtpConfig, type LmtpTarget, lmtpPlugin, lmtpSchema } from './lmtp.ts'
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
  return [
    toobusyPlugin(),
    statusPlugin,
    smtpForwardPlugin(),
    smtpProxyPlugin(),
    lmtpPlugin,
    flatFilePlugin(),
    ...builtInNotices,
  ]
}
