/** What the app fetches at start from `<prefix>/config.json`. No secrets: it is served without authentication. */
export interface RuntimeConfig {
  readonly title: string
  readonly sessionUrl: string
  readonly authUrl: string
  readonly auth: 'cookie' | 'basic'
  readonly undoSendMs: number
}
