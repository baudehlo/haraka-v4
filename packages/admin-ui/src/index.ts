import { adminUiService } from './service.ts'

export { type AdminConfig, adminConfigShape, type RuntimeConfig } from './config.ts'
export { type AdminUiServiceOptions, adminUiService, DEFAULT_ASSETS } from './service.ts'

/** The factory `config/services` loads for the line `@haraka/admin-ui` (docs/s-server/DECISIONS.md S1). */
export const service = adminUiService()
